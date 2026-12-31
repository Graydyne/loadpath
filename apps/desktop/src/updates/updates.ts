import {
  type Author,
  type CheckAnswer,
  type LoadpathError,
  type RestartAnswer,
  type UpdatePhase,
  type UpdateView,
  commandText,
  loadpathError,
  authorName,
  isPerson,
} from "@loadpath/contracts"
import type { AppHost } from "@loadpath/server"
import { Result } from "effect"
import { type LatestRelease, isNewer } from "./latest.ts"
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
 *
 * Check for Updates (the person's own check) checks at once and answers where they asked. It
 * shares the schedule's check and the title bar's button; a build that does not update itself
 * looks up the latest release instead and offers its page, never an install.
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

/**
 * Whether this build updates itself: its updater; or why not, with where a person can still look
 * for a newer release (`elsewhere`: GitHub, never installed); or nothing at all (`off`).
 */
export type UpdateSource =
  | { readonly kind: "off"; readonly reason: string }
  | { readonly kind: "elsewhere"; readonly reason: string; readonly latest: LatestRelease }
  | {
      readonly kind: "on"
      readonly connect: (listener: (event: UpdaterEvent) => void) => UpdaterPort
    }

/**
 * Whether this build updates itself. Only a signed macOS release carries an update feed
 * (`app-update.yml`, written by `dist:release`): Squirrel.Mac installs an update only when it is
 * signed by the same Developer ID as the running app, so an unsigned build could never install one.
 * Every other installed build can still look up the latest release, for the person to download.
 */
export const updateSource = (
  build: {
    readonly platform: NodeJS.Platform
    readonly isPackaged: boolean
    /** `<resources>/app-update.yml` exists. */
    readonly hasFeed: boolean
  },
  connect: (listener: (event: UpdaterEvent) => void) => UpdaterPort,
  latest: LatestRelease,
): UpdateSource => {
  if (!build.isPackaged)
    return { kind: "off", reason: "Loadpath runs from source here, so it does not update itself." }
  if (build.platform !== "darwin")
    return { kind: "elsewhere", reason: "Loadpath updates itself on macOS only, for now.", latest }
  if (!build.hasFeed)
    return {
      kind: "elsewhere",
      reason: "This build is not a signed release, so it does not update itself.",
      latest,
    }
  return { kind: "on", connect }
}

/** A person's check that got no answer, in plain words; what went wrong is in the log. */
export const CHECK_FAILED = "Couldn't reach the update server. Check your connection and try again."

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
  /**
   * The person asked (Check for Updates): check now and answer when it is known. A check already
   * running, theirs or the schedule's, is joined rather than started again. An update already on
   * offer answers at once. A version they skipped is offered again: they asked.
   */
  readonly check: () => Promise<CheckAnswer>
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

const DISK_FULL = /ENOSPC/
const NETWORK = /net::ERR_|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN/

/** The updater's error in a sentence the person can act on; its own words go to the log. */
const plainError = (message: string): string =>
  SIGNATURE.test(message)
    ? "The downloaded update was refused: it is not signed by the same developer as this app."
    : NETWORK.test(message)
      ? "Loadpath could not reach the update server. Check the internet connection, then retry."
      : DISK_FULL.test(message)
        ? "There is not enough free space on the disk for the update. Free some, then retry."
        : "Something went wrong with the update. Retry, or download the new version from GitHub."

const iso = (ms: number) => new Date(ms).toISOString()
const refused = (reason: string): RestartAnswer => ({ state: "refused", reason })

export const createUpdates = (options: UpdatesOptions): Updates => {
  const { clock, log } = options
  const { source } = options
  let phase: UpdatePhase =
    source.kind === "on"
      ? { state: "idle", checkedAt: null }
      : { state: "off", reason: source.reason }
  let cancelTimer: (() => void) | null = null
  /** The time limit on "restarting": set on entering that state and cancelled on leaving it. */
  let cancelRestartLimit: (() => void) | null = null
  let restarting: Promise<RestartAnswer> | null = null
  /** The person's checks waiting for the one running now. */
  let waiting: ((answer: CheckAnswer) => void)[] = []
  /** The person's check of the latest release, in a build that does not update itself. */
  let lookingUp: Promise<CheckAnswer> | null = null
  const view = (): UpdateView => ({ running: options.running, update: phase })

  /** What the update on offer now means to a person who asked; null while nothing is known. */
  const answerNow = (): CheckAnswer | null => {
    switch (phase.state) {
      case "off":
        return { state: "off", reason: phase.reason }
      case "checking":
        return null
      case "idle":
        return { state: "latest", running: options.running }
      case "failed":
        return phase.stage === "check"
          ? { state: "failed", error: CHECK_FAILED }
          : { state: "available", version: phase.version }
      case "available":
      case "downloading":
      case "ready":
      case "restarting":
        return { state: "available", version: phase.version }
    }
  }

  /** Answer the person's checks once the one running has an answer. */
  const answerWaiting = () => {
    const answer = answerNow()
    if (answer === null || waiting.length === 0) return
    const answered = waiting
    waiting = []
    log(`update: the person's check found ${answer.state}`)
    for (const resolve of answered) resolve(answer)
  }

  const dispatch = (event: UpdateEvent) => {
    const next = stepUpdate(phase, event)
    if (next === phase) return
    phase = next
    cancelRestartLimit?.()
    cancelRestartLimit =
      next.state === "restarting" ? clock.after(RESTART_TIMEOUT_MS, notRestarted) : null
    log(`update: ${next.state}${"version" in next ? ` ${next.version}` : ""}`)
    options.onChange(view())
  }

  const installFailed = (error: string) =>
    dispatch({ type: "failed", error, retryAt: iso(clock.now()) })

  /** Installing quits the app. Still here after the limit, it did not happen: say so. */
  function notRestarted() {
    log(`update: no restart after ${RESTART_TIMEOUT_MS / 1000} s`)
    installFailed(NOT_RESTARTED)
  }

  const schedule = (ms: number) => {
    cancelTimer?.()
    cancelTimer = clock.after(ms, check)
  }

  const port: UpdaterPort | null =
    source.kind === "on"
      ? source.connect((event) => {
          heard(event)
          answerWaiting()
        })
      : null

  function heard(event: UpdaterEvent) {
    switch (event.type) {
      case "found":
        // A person who asked is shown even the version they skipped.
        if (event.version === options.skipped() && waiting.length === 0) {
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
  }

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
    try {
      port.install()
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      log(`update failed: ${why}`)
      installFailed(plainError(why))
      return refused("The update could not be installed.")
    }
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
    if (!isPerson(author)) {
      // Anyone else only asks: the person sees who asked on the update button and chooses when.
      dispatch({ type: "asked", by: authorName(author), at: iso(clock.now()) })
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

  const lookUp = async (latest: LatestRelease): Promise<CheckAnswer> => {
    try {
      const version = await latest()
      log(`update: the latest release is ${version}`)
      return isNewer(version, options.running)
        ? { state: "download", version }
        : { state: "latest", running: options.running }
    } catch (error) {
      log(`update check failed: ${error instanceof Error ? error.message : String(error)}`)
      return { state: "failed", error: CHECK_FAILED }
    }
  }

  const checkNow = (): Promise<CheckAnswer> => {
    if (source.kind === "elsewhere") {
      lookingUp ??= lookUp(source.latest).finally(() => {
        lookingUp = null
      })
      return lookingUp
    }
    const known = phase.state === "checking" ? null : answerNow()
    // Only idle or a failed check asks the feed again; anything on offer is answered as it is.
    if (known !== null && known.state !== "latest" && known.state !== "failed")
      return Promise.resolve(known)
    const answer = new Promise<CheckAnswer>((resolve) => waiting.push(resolve))
    if (phase.state !== "checking") {
      cancelTimer?.()
      check()
      answerWaiting()
    }
    return answer
  }

  return {
    view,
    check: checkNow,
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
