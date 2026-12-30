import {
  type Author,
  type CommandClient,
  type LoadpathError,
  type RunAnswered,
  type SessionEvent,
  type StudySnapshot,
  percentOf,
} from "@loadpath/contracts"
import {
  type Session,
  type SessionOptions,
  type Workspace,
  resolveTools,
  sessionScoped,
  workspaceScoped,
} from "@loadpath/server"
import { sweepAbandoned } from "@loadpath/temp"
import type { Host } from "@loadpath/tools"
import { Effect, type Result, Scope } from "effect"
import type { Output } from "./cli.ts"
import { samplesDirOf, thisInstall, toolsLookup } from "./install.ts"

let swept = false

/**
 * Held for as long as the host lives: its scratch folder goes when the host ends. The first one
 * also clears, in the background, the scratch folders of sessions whose process has died.
 */
const heldByHost = <A>(host: Host, acquire: Effect.Effect<A, never, Scope.Scope>): A => {
  if (!swept) {
    swept = true
    Effect.runFork(sweepAbandoned())
  }
  // oxlint-disable-next-line no-restricted-properties -- host.scope is open while main runs
  return Effect.runSync(acquire.pipe(Scope.provide(host.scope)))
}

/**
 * The native tools, resolved here once at the edge, and (inside the app) its bundled samples: from
 * the install this CLI runs as (install.ts).
 */
const hostOptions = (options: Omit<SessionOptions, "tools">): SessionOptions => {
  const install = thisInstall()
  const samplesDir = samplesDirOf(install)
  return {
    ...options,
    tools: resolveTools(toolsLookup(install)),
    ...(samplesDir === undefined ? {} : { samplesDir }),
  }
}

/**
 * A session owned by this process. When the host is told to stop, its run or sweep is cancelled
 * and awaited, so the solver and mesher are gone before the process exits.
 */
export const hostedSession = (
  host: Host,
  author: Author,
  options: Omit<SessionOptions, "tools">,
): Session => {
  const session = heldByHost(host, sessionScoped(hostOptions(options)))
  host.onStop(() => session.execute({ cmd: "study.cancel" }, author))
  return session
}

/**
 * Study tabs owned by this process (`loadpath serve`). When the host is told to stop, every tab's
 * run or sweep is cancelled and awaited.
 */
export const hostedWorkspace = (
  host: Host,
  author: Author,
  options: Omit<SessionOptions, "tools">,
): Workspace => {
  const workspace = heldByHost(host, workspaceScoped(hostOptions(options)))
  host.onStop(() =>
    Promise.all(workspace.sessions().map((s) => s.execute({ cmd: "study.cancel" }, author))),
  )
  return workspace
}

/** The study one CLI command works on, in the app or in this process (place.ts opens it). */
export interface Study {
  /** Runs commands on it, credited to the command's author. */
  readonly client: CommandClient
  /** The study after the last command. */
  readonly snapshot: () => StudySnapshot
  readonly subscribe: (listener: (event: SessionEvent) => void) => () => void
}

/** Run the study, reporting each stage on stderr. */
export const runStudy = async (
  host: Host,
  { subscribe, client }: Study,
  out: Output,
): Promise<Result.Result<RunAnswered, LoadpathError>> => {
  let stage = ""
  const stop = subscribe((event) => {
    if (event.type === "run.progress" && event.progress.stage !== stage) {
      stage = event.progress.stage
      out.note(`loadpath: ${stage} (${percentOf(event.progress)}%)`)
    }
  })
  // Ctrl-C (or SIGTERM, SIGHUP) cancels the run through the study's stop action, so the
  // solver stops and no process is left behind; a second one quits at once.
  const say = host.onStop(() =>
    out.note("loadpath: cancelling the run (Ctrl-C again to quit at once)"),
  )
  try {
    return await client.run({ cmd: "study.run" })
  } finally {
    say()
    stop()
  }
}
