import { homedir } from "node:os"
import { dirname, resolve } from "node:path"
import {
  AppDisconnected,
  AppVersionMismatch,
  type Author,
  type LoadpathError,
  type Send,
  type StudySnapshot,
  commandClient,
  isRecord,
} from "@loadpath/contracts"
import type { WsBackend } from "@loadpath/mcp"
import { DEFAULT_SWEEP_LIMIT, cliTokenDir, sessionSend } from "@loadpath/server"
import { type Headless, ranHeadless } from "@loadpath/text"
import { type Host, currentOs } from "@loadpath/tools"
import { Effect, Result, Scope } from "effect"
import { connectHint } from "./agent-hint.ts"
import { appOrHeadless } from "./app-bridge.ts"
import { IN_CI, isCi, keptHeadless } from "./app-launch.ts"
import type { Output } from "./cli.ts"
import { type Study, hostedSession } from "./study.ts"

/*
 * Where a command's study runs. A command that solves works in the Loadpath app, in a tab of its
 * own, so the person sees it; what cannot or should not says why, in its output (Output.ranIn).
 */

type Place =
  /** In the app, unless there is none, or --headless, LOADPATH_HEADLESS or CI. */
  | { readonly kind: "app" }
  /** Opens a study, always in this process: the reason, as its output gives it. */
  | { readonly kind: "here"; readonly why: string }
  /** Opens no study of its own. */
  | { readonly kind: "none"; readonly why: string }

/** Every command of the CLI. One that is missing here does not compile (main.ts). */
export const PLACES = {
  run: { kind: "app" },
  sweep: { kind: "app" },
  converge: { kind: "app" },
  render: { kind: "app" },
  report: { kind: "app" },
  export: { kind: "app" },
  check: { kind: "here", why: "check only reads the study and solves nothing" },
  "report-issue": {
    kind: "here",
    why: "report-issue repeats a problem on its own, apart from an app that may be part of it",
  },
  commands: { kind: "none", why: "prints the command catalog" },
  serve: { kind: "none", why: "is itself the server an app or an agent connects to" },
  mcp: { kind: "none", why: "chooses the app or a session of its own for an agent (mcp.ts)" },
  doctor: { kind: "none", why: "checks this computer" },
} as const satisfies Readonly<Record<string, Place>>

export type CliCommand = keyof typeof PLACES

/** The commands that open a study. */
type StudyCommand = {
  readonly [K in CliCommand]: (typeof PLACES)[K]["kind"] extends "none" ? never : K
}[CliCommand]

export interface Opening {
  readonly command: StudyCommand
  /** The script or study file. Relative paths in it resolve next to it; its tab is named after it. */
  readonly file: string
  readonly author: Author
  /** --headless. */
  readonly headless: boolean
  readonly out: Output
  /** The files the command line named to write: their folders may be written in the app too. */
  readonly writes?: readonly string[]
  readonly sweepLimit?: number
  /** How to look at the study in the app after a headless run: a sentence. */
  readonly see: string
}

/** Why this command never looks for the app; null when it does. */
const stayingHeadless = ({ command, headless }: Opening): Headless | null => {
  const place: Place = PLACES[command]
  if (place.kind === "here") return { reason: "command", why: place.why }
  return keptHeadless(headless, process.env) ?? (isCi(process.env) ? IN_CI : null)
}

/** The app's errors in the terms of a command: what to run, never an MCP tool to call. */
const inCliWords = (error: LoadpathError, command: string): LoadpathError => {
  if (error._tag === "AppDisconnected")
    return new AppDisconnected({
      message: error.message,
      fix: `The app was closed or restarted. Run \`loadpath ${command}\` again once it is open.`,
    })
  if (error._tag !== "AppVersionMismatch") return error
  const app = isRecord(error.details) ? error.details["app"] : null
  const connector = isRecord(app) ? app["connector"] : null
  const own =
    typeof connector === "string" ? `\`${connector} ${command}\`` : "the `loadpath` inside the app"
  return new AppVersionMismatch({
    message: error.message,
    fix: `Run the command that came with the app, ${own}, or update Loadpath so the two match. To run without the app, where the user sees nothing, add --headless.`,
    ...(error.details === undefined ? {} : { details: error.details }),
  })
}

/** A study in a tab of the app. */
const inApp = async (
  host: Host,
  backend: WsBackend,
  opening: Opening,
  opened: boolean,
): Promise<Result.Result<Study, LoadpathError>> => {
  // The process ends once nothing holds it open, and the tab is then free for another script.
  await Effect.runPromise(
    Scope.addFinalizer(
      host.scope,
      Effect.promise(() => backend.close()),
    ),
  )
  const { command, out, file } = opening
  // In the app the agents' rules hold (folders, pausing): it cannot tell who typed the command.
  const author: Author = { kind: "agent", name: opening.author.name }
  const cliWords = (error: LoadpathError) => inCliWords(error, command)
  const tab = await backend.ownTab({
    author,
    script: {
      file: resolve(file),
      writes: (opening.writes ?? []).map((path) => dirname(resolve(path))),
      sweepLimit: opening.sweepLimit ?? DEFAULT_SWEEP_LIMIT,
    },
    show: opened,
  })
  if (Result.isFailure(tab)) return Result.fail(cliWords(tab.failure))
  const { title } = tab.success
  out.ranIn({
    place: "app",
    tab: title,
    note: `Runs in the Loadpath app, in the tab ${title}.`,
  })
  const first = await backend.snapshot()
  if (Result.isFailure(first)) return Result.fail(cliWords(first.failure))
  let latest: StudySnapshot = first.success
  const send: Send = async (sent, by) => {
    const reply = await backend.send(sent, by)
    const after = await backend.snapshot()
    if (Result.isSuccess(after)) latest = after.success
    return Result.mapError(reply, cliWords)
  }
  host.onStop(() => backend.send({ cmd: "study.cancel" }, author))
  return Result.succeed({
    client: commandClient(send, author),
    snapshot: () => latest,
    subscribe: backend.subscribe,
  })
}

/** An empty study for one command, in the app or here, having said which. */
export const newStudy = async (
  host: Host,
  opening: Opening,
): Promise<Result.Result<Study, LoadpathError>> => {
  const { out, author, file } = opening
  const staying = stayingHeadless(opening)
  // CI and batch work asked not to be watched; for the rest, a connected agent is better off.
  if (staying === null || staying.reason === "command") {
    const home = homedir()
    const machine = { home, platform: currentOs().name, env: process.env }
    const hint = connectHint({ machine, cwd: process.cwd(), dir: cliTokenDir() })
    if (hint !== null) out.hint(hint)
  }
  const chosen =
    staying === null
      ? await appOrHeadless(process.env["LOADPATH_TOKEN"])
      : { kind: "headless" as const, ...staying }
  if (chosen.kind === "bridged") {
    if (chosen.refused !== null) {
      await chosen.backend.close()
      return Result.fail(inCliWords(chosen.refused, opening.command))
    }
    return inApp(host, chosen.backend, opening, chosen.opened !== null)
  }
  out.ranIn({
    place: "headless",
    reason: chosen.reason,
    note: ranHeadless(chosen, opening.see),
  })
  const session = hostedSession(host, author, {
    workDir: dirname(resolve(file)),
    ...(opening.sweepLimit === undefined ? {} : { sweepLimit: opening.sweepLimit }),
  })
  return Result.succeed({
    client: commandClient(sessionSend(session), author),
    snapshot: session.snapshot,
    subscribe: session.subscribe,
  })
}

/** A study with the study file opened; relative paths resolve next to the file. */
export const openStudy = async (
  host: Host,
  opening: Omit<Opening, "see">,
): Promise<Result.Result<Study, LoadpathError>> => {
  const study = await newStudy(host, {
    ...opening,
    see: "Open the study file in Loadpath to see it.",
  })
  if (Result.isFailure(study)) return study
  const path = resolve(opening.file)
  return Result.map(
    await study.success.client.run({ cmd: "study.open", path }),
    () => study.success,
  )
}
