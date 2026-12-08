import type { UpdatePhase } from "@loadpath/contracts"

/*
 * The update's one state and its one writer. Every change goes through `stepUpdate`; an event
 * that does not fit the state leaves it unchanged, so a late download report cannot undo a ready
 * update and "restart" means nothing until one is ready. Nothing downloads until the person
 * chooses Install ("download"); a skipped version goes back to idle. A failure keeps what failed:
 * a check (quiet), a download (Retry downloads again) or an install (Retry restarts again).
 */

export type UpdateEvent =
  | { readonly type: "check" }
  | { readonly type: "found"; readonly version: string }
  | { readonly type: "none"; readonly at: string }
  | { readonly type: "download" }
  | { readonly type: "progress"; readonly percent: number }
  | { readonly type: "downloaded"; readonly version: string }
  | { readonly type: "failed"; readonly error: string; readonly retryAt: string }
  | { readonly type: "skip"; readonly at: string }
  | { readonly type: "asked"; readonly by: string; readonly at: string }
  | { readonly type: "answered" }
  | { readonly type: "restart" }

const percentOf = (raw: number) => Math.min(100, Math.max(0, Math.round(raw)))

/** The version the person can download in this state: one found, or one whose download failed. */
const downloadable = (phase: UpdatePhase): string | null =>
  phase.state === "available" || (phase.state === "failed" && phase.stage === "download")
    ? phase.version
    : null

/** The version a restart installs: one ready, or one whose install did not happen. */
const installable = (phase: UpdatePhase): string | null =>
  phase.state === "ready" || (phase.state === "failed" && phase.stage === "install")
    ? phase.version
    : null

export const stepUpdate = (phase: UpdatePhase, event: UpdateEvent): UpdatePhase => {
  if (phase.state === "off") return phase
  switch (event.type) {
    case "check":
      // A failed install keeps its download: checking again would offer it to download anew.
      return phase.state === "idle" || (phase.state === "failed" && phase.stage !== "install")
        ? { state: "checking" }
        : phase
    case "found":
      return phase.state === "checking" ? { state: "available", version: event.version } : phase
    case "none":
      return phase.state === "checking" ? { state: "idle", checkedAt: event.at } : phase
    case "download": {
      const version = downloadable(phase)
      return version === null ? phase : { state: "downloading", version, percent: 0 }
    }
    case "progress":
      return phase.state === "downloading"
        ? { state: "downloading", version: phase.version, percent: percentOf(event.percent) }
        : phase
    case "downloaded":
      return phase.state === "downloading"
        ? { state: "ready", version: event.version, asked: null }
        : phase
    case "failed": {
      const { error, retryAt } = event
      switch (phase.state) {
        // A ready update stays ready: it is on disk, signature checked, and installs on quit.
        case "idle":
        case "ready":
        case "failed":
          return phase
        case "checking":
          return { state: "failed", stage: "check", error, retryAt }
        case "available":
        case "downloading":
          return { state: "failed", stage: "download", version: phase.version, error, retryAt }
        case "restarting":
          return { state: "failed", stage: "install", version: phase.version, error, retryAt }
      }
    }
    case "skip":
      return downloadable(phase) === null ? phase : { state: "idle", checkedAt: event.at }
    case "asked":
      return phase.state === "ready" ? { ...phase, asked: { by: event.by, at: event.at } } : phase
    case "answered":
      return phase.state === "ready" ? { ...phase, asked: null } : phase
    case "restart": {
      const version = installable(phase)
      return version === null ? phase : { state: "restarting", version }
    }
  }
}
