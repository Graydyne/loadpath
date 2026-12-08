import {
  type Author,
  type LoadpathError,
  type RestartAnswer,
  type UpdatePhase,
  type UpdateView,
  commandText,
  loadpathError,
} from "@loadpath/contracts"
import type { AppHost } from "@loadpath/server"
import { Result } from "effect"
import { type UpdateEvent, stepUpdate } from "./machine.ts"

/*
 * The app's updates: when to check, what each answer from the updater does to the state
 * (machine.ts), and restarting to install. electron-updater, the clock and the restart checks are
 * ports, so all of it is tested without Electron (electron.ts is the real updater).
 *
 * It checks a little after the window is up and every few hours. A newer version is offered in the
 * title bar; it downloads once the person chooses Install (or is never offered again once they
 * skip it), and it never restarts on its own: a ready update installs when the person presses
 * Restart, or when they next quit. A failed check is logged and tried again later, quietly; a
 * failed download is shown, with Retry. A restart that has not happened RESTART_TIMEOUT_MS after
 * installing began (Squirrel refused it, or a build that cannot install) is a failed install, with
 * Retry: the button never says "Restarting" for longer than that.
 */

/** After start-up, so the first check never competes with the window opening. */
export const FIRST_CHECK_MS = 10_000
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000
export const RETRY_AFTER_MS = 60 * 60 * 1000
/** Installing quits the app within seconds; still running after this, it did not install. */
export const RESTART_TIMEOUT_MS = 30_000

const NOT_RESTARTED =
  "Loadpath did not restart to install it. Try again, or quit and reopen Loadpath."

/** What the updater reports. */
export type UpdaterEvent =
  | { readonly type: "found"; readonly version: string }
  | { readonly type: "none" }
  | { readonly type: "progress"; readonly percent: number }
  /** Downloaded and, on macOS, accepted by Squirrel.Mac's code-signature check. */
  | { readonly type: "downloaded"; readonly version: string }
  | { readonly type: "error"; readonly message: string }

export interface UpdaterPort {
  /** Ask the feed; the answer arrives as events. Nothing downloads until `download`. */
  readonly check: () => void
  /** Download the version the last check found; progress, the end or an error arrive as events. */
  readonly download: () => void
  /** Quit and install the downloaded update, then open the new version. */
  readonly install: () => void
}

/** Whether this build updates itself: its updater, or why not. */
export type UpdateSource =
  | { readonly kind: "off"; readonly reason: string }
  | {
      readonly kind: "on"
      readonly connect: (listener: (event: UpdaterEvent) => void) => UpdaterPort
    }

/**
 * Whether this build updates itself. Only a signed macOS release carries an update feed
 * (`app-update.yml`, written by `dist:release`): Squirrel.Mac installs an update only when it is
 * signed by the same Developer ID as the running app, so an unsigned build could never install one.
 */
export const updateSource = (
  build: {
    readonly platform: NodeJS.Platform
    readonly isPackaged: boolean
    /** `<resources>/app-update.yml` exists. */
    readonly hasFeed: boolean
  },
  connect: (listener: (event: UpdaterEvent) => void) => UpdaterPort,
): UpdateSource => {
  if (!build.isPackaged)
    return { kind: "off", reason: "Loadpath runs from source here, so it does not update itself." }
  if (build.platform !== "darwin")
    return { kind: "off", reason: "Loadpath updates itself on macOS only, for now." }
  if (!build.hasFeed)
    return {
      kind: "off",
      reason: "This build is not a signed release, so it does not update itself.",
    }
  return { kind: "on", connect }
}

export interface Clock {
  readonly now: () => number
  /** Call `fire` once after `ms`; returns a function that cancels it. */
  readonly after: (ms: number, fire: () => void) => () => void
}

export interface UpdatesOptions {
  /** The version running now. */
  readonly running: string
  readonly source: UpdateSource
  readonly clock: Clock
  readonly log: (line: string) => void
  /** Every change of the view (the window's update line follows it). */
  readonly onChange: (view: UpdateView) => void
  /** Null when a restart may go ahead now, else why not (restart.ts). */
  readonly holdRestart: () => Promise<string | null>
  /** Just before installing: keep the tabs for the new version to reopen. */
  readonly beforeRestart: () => Promise<void>
  /** The version the person skipped, kept between launches (prefs); null when none. */
  readonly skipped: () => string | null
  /** Keep `version` as skipped. */
  readonly skip: (version: string) => void
}

export interface Updates {
  readonly view: () => UpdateView
  /** Begin checking: the first check a little later, then every few hours. */
  readonly start: () => void
  /** The person pressed Restart: install now, unless a run or unsaved changes hold it back. */
  readonly restart: () => Promise<RestartAnswer>
  /** The person dismissed the update (Later): an agent's request to restart is answered. */
  readonly answered: () => void
  /** The person chose Install, or Retry after a failed download. */
  readonly download: () => void
  /** The person chose Skip this version. */
  readonly skip: () => void
  /** app.update for agents (session-core's workspace). */
  readonly host: AppHost
}

const SIGNATURE = /code signature|did not pass validation|code requirement/i

const NETWORK = /net::ERR_|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN/

/** The updater's error in a sentence the person can act on; a refused signature in plain words. */
const plainError = (message: string): string =>
  SIGNATURE.test(message)
    ? "The downloaded update was refused: it is not signed by the same developer as this app."
    : NETWORK.test(message)
      ? "Loadpath could not reach the update server. Check the internet connection, then retry."
      : (message.split("\n")[0] ?? message).slice(0, 200)

const iso = (ms: number) => new Date(ms).toISOString()
const refused = (reason: string): RestartAnswer => ({ state: "refused", reason })

export const createUpdates = (options: UpdatesOptions): Updates => {
  const { clock, log } = options
  let phase: UpdatePhase =
    options.source.kind === "off"
      ? { state: "off", reason: options.source.reason }
      : { state: "idle", checkedAt: null }
  let cancelTimer: (() => void) | null = null
  let restarting: Promise<RestartAnswer> | null = null
  const view = (): UpdateView => ({ running: options.running, update: phase })

  const dispatch = (event: UpdateEvent) => {
    const next = stepUpdate(phase, event)
    if (next === phase) return
    phase = next
    log(`update: ${next.state}${"version" in next ? ` ${next.version}` : ""}`)
    options.onChange(view())
  }

  const schedule = (ms: number) => {
    cancelTimer?.()
    cancelTimer = clock.after(ms, check)
  }

  const port: UpdaterPort | null =
    options.source.kind === "off"
      ? null
      : options.source.connect((event) => {
          switch (event.type) {
            case "found":
              if (event.version === options.skipped()) {
                log(`update: ${event.version} was skipped`)
                dispatch({ type: "none", at: iso(clock.now()) })
                return schedule(CHECK_EVERY_MS)
              }
              return dispatch(event)
            case "progress":
            case "downloaded":
              return dispatch(event)
            case "none":
              dispatch({ type: "none", at: iso(clock.now()) })
              return schedule(CHECK_EVERY_MS)
            case "error": {
              log(`update failed: ${event.message}`)
              // A wrongly signed update would fail the same way again soon: wait the long interval.
              const wait = SIGNATURE.test(event.message) ? CHECK_EVERY_MS : RETRY_AFTER_MS
              const installing = phase.state === "restarting"
              dispatch({
                type: "failed",
                error: plainError(event.message),
                retryAt: iso(clock.now() + wait),
              })
              // A failed install keeps its download for Retry; checking again would drop it.
              return installing ? undefined : schedule(wait)
            }
          }
        })

  function check() {
    cancelTimer = null
    if (port === null) return
    dispatch({ type: "check" })
    if (phase.state === "checking") port.check()
  }

  /** Ready to install: downloaded, or an install that did not happen and can be tried again. */
  const installable = () =>
    phase.state === "ready" || (phase.state === "failed" && phase.stage === "install")

  const restartNow = async (): Promise<RestartAnswer> => {
    if (port === null || !installable()) return refused("No update is ready to install yet.")
    const held = await options.holdRestart()
    if (held !== null) return refused(held)
    await options.beforeRestart()
    dispatch({ type: "restart" })
    log("update: installing and restarting")
    const failed = (error: string) => dispatch({ type: "failed", error, retryAt: iso(clock.now()) })
    try {
      port.install()
    } catch (error) {
      failed(plainError(error instanceof Error ? error.message : String(error)))
      return refused("The update could not be installed.")
    }
    // Installing quits the app. Still here after the timeout, it did not happen: say so.
    clock.after(RESTART_TIMEOUT_MS, () => {
      if (phase.state !== "restarting") return
      log(`update: no restart after ${RESTART_TIMEOUT_MS / 1000} s`)
      failed(NOT_RESTARTED)
    })
    return { state: "restarting" }
  }

  const restart = (): Promise<RestartAnswer> => {
    // Two presses at once share one restart (and one round of questions).
    restarting ??= restartNow().finally(() => {
      restarting = null
    })
    return restarting
  }

  const nothingReady = (): LoadpathError =>
    loadpathError(
      "NoUpdate",
      phase.state === "off" ? phase.reason : "No update is ready to install yet.",
      `${commandText({ cmd: "app.update" })} shows where the update stands; the user installs it from the title bar.`,
    )

  const restartToUpdate = async (
    author: Author,
  ): Promise<Result.Result<UpdateView, LoadpathError>> => {
    if (!installable()) return Result.fail(nothingReady())
    if (author.kind === "agent") {
      // An agent only asks: the person sees who asked on the update button and chooses when.
      dispatch({ type: "asked", by: author.name, at: iso(clock.now()) })
      return Result.succeed(view())
    }
    const answer = await restart()
    return answer.state === "restarting"
      ? Result.succeed(view())
      : Result.fail(
          loadpathError(
            "Busy",
            answer.reason,
            "Try again once the run has finished and the changes are saved or let go.",
          ),
        )
  }

  return {
    view,
    start: () => {
      if (port === null) return
      log(
        `update: checking in ${FIRST_CHECK_MS / 1000} s, then every ${CHECK_EVERY_MS / 3_600_000} h`,
      )
      schedule(FIRST_CHECK_MS)
    },
    restart,
    answered: () => dispatch({ type: "answered" }),
    download: () => {
      if (port === null) return
      const before = phase
      dispatch({ type: "download" })
      if (phase !== before) port.download()
    },
    skip: () => {
      const version =
        phase.state === "available" || (phase.state === "failed" && phase.stage === "download")
          ? phase.version
          : null
      if (version === null) return
      options.skip(version)
      dispatch({ type: "skip", at: iso(clock.now()) })
      schedule(CHECK_EVERY_MS)
    },
    host: { update: view, restartToUpdate },
  }
}
