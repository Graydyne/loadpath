import type { UpdatePhase } from "@loadpath/contracts"

/*
 * The update's one state and its one writer. Every change goes through `stepUpdate`; an event
 * that does not fit the state leaves it unchanged, so a late download report cannot undo a ready
 * update and "restart" means nothing until one is ready.
 */

export type UpdateEvent =
  | { readonly type: "check" }
  | { readonly type: "found"; readonly version: string }
  | { readonly type: "none"; readonly at: string }
  | { readonly type: "progress"; readonly percent: number }
  | { readonly type: "downloaded"; readonly version: string }
  | { readonly type: "failed"; readonly error: string; readonly retryAt: string }
  | { readonly type: "asked"; readonly by: string; readonly at: string }
  | { readonly type: "answered" }
  | { readonly type: "restart" }

const percentOf = (raw: number) => Math.min(100, Math.max(0, Math.round(raw)))

export const stepUpdate = (phase: UpdatePhase, event: UpdateEvent): UpdatePhase => {
  if (phase.state === "off") return phase
  switch (event.type) {
    case "check":
      return phase.state === "idle" || phase.state === "failed" ? { state: "checking" } : phase
    case "found":
      return phase.state === "checking" ? { state: "available", version: event.version } : phase
    case "none":
      return phase.state === "checking" ? { state: "idle", checkedAt: event.at } : phase
    case "progress":
      return phase.state === "available" || phase.state === "downloading"
        ? { state: "downloading", version: phase.version, percent: percentOf(event.percent) }
        : phase
    case "downloaded":
      return phase.state === "available" || phase.state === "downloading"
        ? { state: "ready", version: event.version, asked: null }
        : phase
    case "failed":
      // A ready update stays ready: it is on disk, signature checked, and installs on quit.
      return phase.state === "idle" || phase.state === "ready"
        ? phase
        : { state: "failed", error: event.error, retryAt: event.retryAt }
    case "asked":
      return phase.state === "ready" ? { ...phase, asked: { by: event.by, at: event.at } } : phase
    case "answered":
      return phase.state === "ready" ? { ...phase, asked: null } : phase
    case "restart":
      return phase.state === "ready" ? { state: "restarting", version: phase.version } : phase
  }
}
