import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve } from "node:path"
import type { AppHello, LoadpathError } from "@loadpath/contracts"
import { ProcessLayer, runProcess } from "@loadpath/tools"
import { Effect, Result } from "effect"
import type { Install } from "./install.ts"

/*
 * `loadpath mcp` in auto mode picks its backend here. An app that answers is driven, so the person
 * watches. When none answers and the app is installed, it is opened in the background (it does not
 * take focus) and driven once it answers. Headless only in CI, where no app is installed or can be
 * opened, or when the app does not answer in time; the caller says which on stderr. An app of
 * another protocol counts as an answer: every tool then says how to match (hello, RPC_PROTOCOL).
 */

/** Opens the installed app; tests pass a fake, so no test opens the person's real app. */
export interface AppLauncher {
  /** The app to open, or null when none is installed. */
  readonly find: () => string | null
  /** Open it in the background, without focus: null once asked, else why it could not be. */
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
  | { readonly kind: "headless"; readonly why: string }

interface Closable {
  readonly close: () => Promise<void>
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** How long an app opened by `loadpath mcp` has to answer: a cold start, with its server. */
export const APP_START_TIMEOUT_MS = 20_000

/** CI services set CI (to "true", "1" or a name); "", "0" and "false" mean it is not. */
export const isCi = (env: Readonly<Record<string, string | undefined>>): boolean => {
  const value = env["CI"]?.trim().toLowerCase() ?? ""
  return value !== "" && value !== "0" && value !== "false"
}

export const autoBackend = async <B extends Closable>(options: {
  readonly attempt: () => Promise<Attempt<B>>
  /** CI is set: never open an app. */
  readonly ci: boolean
  /** Null where this platform opens no app. */
  readonly launcher: AppLauncher | null
  /** How long an opened app has to answer. */
  readonly timeoutMs: number
  readonly pollMs: number
}): Promise<AutoBackend<B>> => {
  /** The bridged backend when the app answered (in any protocol), else null after closing it. */
  const answered = async (opened: string | null): Promise<AutoBackend<B> | null> => {
    const { backend, connected } = await options.attempt()
    if (Result.isSuccess(connected)) return { kind: "bridged", backend, opened, refused: null }
    if (connected.failure._tag === "AppVersionMismatch")
      return { kind: "bridged", backend, opened, refused: connected.failure }
    await backend.close()
    return null
  }
  const running = await answered(null)
  if (running !== null) return running
  if (options.ci) return { kind: "headless", why: "CI is set, so no Loadpath app is opened" }
  if (options.launcher === null)
    return { kind: "headless", why: "no Loadpath app is running, and it is opened only on macOS" }
  const app = options.launcher.find()
  if (app === null)
    return { kind: "headless", why: "no Loadpath app is running and the app is not installed" }
  const refused = await options.launcher.start(app)
  if (refused !== null) return { kind: "headless", why: `${app} could not be opened: ${refused}` }
  const deadline = Date.now() + options.timeoutMs
  while (Date.now() < deadline) {
    await sleep(options.pollMs)
    const opened = await answered(app)
    if (opened !== null) return opened
  }
  return {
    kind: "headless",
    why: `${app} was opened but did not answer within ${Math.round(options.timeoutMs / 1000)} s`,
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

/**
 * macOS's launcher: `open -g -a <app>`, which leaves the app in the background. A
 * LOADPATH_USER_DATA given to this process goes to the app too, so it writes its token file where
 * this server looks.
 */
export const macLauncher = (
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
