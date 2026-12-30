import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve } from "node:path"
import type { AppHello, LoadpathError } from "@loadpath/contracts"
import {
  APP_COMMAND_ENV,
  APP_EXECUTABLE,
  APP_RESOURCES_ENV,
  executableFromResources,
} from "@loadpath/packaging/cli-launcher"
import { type Os, ProcessLayer, runProcess } from "@loadpath/tools"
import { Effect, Result } from "effect"
import type { Headless } from "@loadpath/text"
import type { Install } from "./install.ts"

/*
 * `loadpath mcp` in auto mode and the commands that solve (place.ts) pick their backend here. An app
 * that answers is driven, so the person watches. When none answers and the app is installed, it is
 * opened (on macOS in the background, without focus) and driven once it answers. Headless only in
 * CI, where no app is installed or can be opened, or when the app does not answer; the caller
 * passes the reason on to the agent and the person. An app of another protocol counts as an answer:
 * the caller then says how to match (hello, RPC_PROTOCOL).
 */

/** Opens the installed app; tests pass a fake, so no test opens the person's real app. */
export interface AppLauncher {
  /** The app to open, or null when none is installed. */
  readonly find: () => string | null
  /** Open it (on macOS without focus): null once asked, else why it could not be. */
  readonly start: (app: string) => Promise<string | null>
}

/** One connection attempt: a backend, and what the app said (or why none answered). */
export interface Attempt<B> {
  readonly backend: B
  readonly connected: Result.Result<AppHello, LoadpathError>
}

export type AutoBackend<B> =
  | {
      readonly kind: "bridged"
      readonly backend: B
      /** The app opened for this server, or null when it was running already. */
      readonly opened: string | null
      /** The app answered in another protocol: tools say so (AppVersionMismatch). */
      readonly refused: LoadpathError | null
    }
  | ({ readonly kind: "headless" } & Headless)

interface Closable {
  readonly close: () => Promise<void>
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** How long an app opened by `loadpath mcp` has to answer: a cold start, with its server. */
export const APP_START_TIMEOUT_MS = 20_000

/** CI services set CI (to "true", "1" or a name); "", "0" and "false" mean it is not. */
export const isCi = (env: Readonly<Record<string, string | undefined>>): boolean => isOn(env["CI"])

const isOn = (given: string | undefined): boolean => {
  const value = given?.trim().toLowerCase() ?? ""
  return value !== "" && value !== "0" && value !== "false"
}

export const IN_CI: Headless = { reason: "ci", why: "CI is set" }

/**
 * Why no app may be looked for, whatever runs on this computer: `--headless`, or
 * LOADPATH_HEADLESS for everything a script or a test starts. Null when one may be.
 */
export const keptHeadless = (
  flag: boolean,
  env: Readonly<Record<string, string | undefined>>,
): Headless | null => {
  if (flag) return { reason: "flag", why: "--headless was given" }
  return isOn(env["LOADPATH_HEADLESS"]) ? { reason: "flag", why: "LOADPATH_HEADLESS is set" } : null
}

export const autoBackend = async <B extends Closable>(options: {
  readonly attempt: () => Promise<Attempt<B>>
  /** CI is set: never open an app. */
  readonly ci: boolean
  readonly launcher: AppLauncher
  /** How long an opened app has to answer. */
  readonly timeoutMs: number
  readonly pollMs: number
}): Promise<AutoBackend<B>> => {
  /** Something holds the agent port, but no token for it is to be found. */
  let locked = false
  /** The bridged backend when the app answered (in any protocol), else null after closing it. */
  const answered = async (opened: string | null): Promise<AutoBackend<B> | null> => {
    const { backend, connected } = await options.attempt()
    if (Result.isSuccess(connected)) return { kind: "bridged", backend, opened, refused: null }
    if (connected.failure._tag === "AppVersionMismatch")
      return { kind: "bridged", backend, opened, refused: connected.failure }
    locked = connected.failure._tag === "AgentTokenMissing"
    await backend.close()
    return null
  }
  const running = await answered(null)
  if (running !== null) return running
  if (options.ci) return { kind: "headless", ...IN_CI }
  // Opening an app does not help here: one is open already, or another program has its port.
  if (locked)
    return {
      kind: "headless",
      reason: "no-answer",
      why: "something answers where the app listens but does not let agents in; `loadpath doctor` says why",
    }
  const app = options.launcher.find()
  if (app === null)
    return {
      kind: "headless",
      reason: "no-app",
      why: "it is not running and is not installed on this computer",
    }
  const refused = await options.launcher.start(app)
  if (refused !== null)
    return { kind: "headless", reason: "no-answer", why: `it could not be opened: ${refused}` }
  const deadline = Date.now() + options.timeoutMs
  while (Date.now() < deadline) {
    await sleep(options.pollMs)
    const opened = await answered(app)
    if (opened !== null) return opened
  }
  return {
    kind: "headless",
    reason: "no-answer",
    why: `it was opened but did not answer within ${Math.round(options.timeoutMs / 1000)} s`,
  }
}

const APP_NAME = "Loadpath.app"

/**
 * The app to open: the one this connector ships in (it speaks this protocol), else Loadpath.app in
 * the person's Applications folder, then in the system's.
 */
export const findApp = (where: {
  readonly install: Install
  readonly home: string
  /** The system's Applications folders (["/Applications"]). */
  readonly applications: readonly string[]
}): string | null => {
  const own =
    where.install.kind === "app" ? resolve(where.install.resources, "..", "..") : undefined
  const candidates = [
    ...(own !== undefined && basename(own).endsWith(".app") ? [own] : []),
    join(where.home, "Applications", APP_NAME),
    ...where.applications.map((dir) => join(dir, APP_NAME)),
  ]
  return candidates.find((path) => existsSync(path)) ?? null
}

/** What the connector's launcher set to run the CLI as Node: the app must start without it. */
const CONNECTOR_ONLY = new Set(["ELECTRON_RUN_AS_NODE", APP_RESOURCES_ENV, APP_COMMAND_ENV])

/**
 * The app to open for `loadpath mcp`: on macOS `open -g`; on Windows and Linux the app this
 * connector ships in, started directly (it opens its window; neither OS has `open -g`). A source
 * checkout opens nothing there. LOADPATH_USER_DATA goes along, as with `open --env`.
 */
export const appLauncher = (
  os: Os,
  install: Install,
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean = existsSync,
): AppLauncher => {
  if (os.name === "darwin") return macLauncher(install, env)
  return {
    find: () => {
      if (install.kind !== "app") return null
      const app = os.path.join(
        install.resources,
        executableFromResources(os.name === "win32" ? "win32" : "linux", APP_EXECUTABLE),
      )
      return exists(app) ? app : null
    },
    start: (app) =>
      os.startDetached(
        app,
        Object.fromEntries(Object.entries(env).filter(([name]) => !CONNECTOR_ONLY.has(name))),
      ),
  }
}

/**
 * macOS's launcher: `open -g -a <app>`, which leaves the app in the background. A
 * LOADPATH_USER_DATA given to this process goes to the app too, so it writes its token file where
 * this server looks.
 */
const macLauncher = (
  install: Install,
  env: Readonly<Record<string, string | undefined>>,
): AppLauncher => ({
  find: () => findApp({ install, home: homedir(), applications: ["/Applications"] }),
  start: (app) => {
    const userData = env["LOADPATH_USER_DATA"]
    const args = [
      "-g",
      ...(userData === undefined || userData === ""
        ? []
        : ["--env", `LOADPATH_USER_DATA=${userData}`]),
      "-a",
      app,
    ]
    return Effect.runPromise(
      runProcess(
        { command: "/usr/bin/open", args, cwd: homedir() },
        { after: "10 seconds", onTimeout: () => "open took over 10 s" },
      ).pipe(
        Effect.map((out) =>
          out.exitCode === 0 ? null : out.stderr.trim() || `open exited ${out.exitCode}`,
        ),
        Effect.catch((error) => Effect.succeed(typeof error === "string" ? error : error.reason)),
        Effect.provide(ProcessLayer),
      ),
    )
  },
})
