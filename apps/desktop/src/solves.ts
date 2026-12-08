import type { SessionEvent, StudySnapshot } from "@loadpath/contracts"

/*
 * The desktop's view of solves, read from the session main holds: whether a run or sweep is going
 * (closing the window then hides it instead), and each one's end (the Dock reports it). The
 * renderer is never asked, so its reloads and guesses cannot disagree with the session.
 */

/** What this module needs of the session (`Session` from @loadpath/server fits). */
export interface SolveSource {
  readonly snapshot: () => Pick<StudySnapshot, "run">
  readonly subscribe: (listener: (event: SessionEvent) => void) => () => void
}

/** Whether the session is solving now (a run or a sweep). */
export const solving = (session: SolveSource): boolean => {
  const run = session.snapshot().run
  return run.state === "busy" && (run.kind === "run" || run.kind === "sweep")
}

/**
 * Call `onEnded(ok)` when a run or sweep ends; a cancelled one is not reported. Given a workspace,
 * every tab's runs.
 */
export const followSolves = (
  source: Pick<SolveSource, "subscribe">,
  onEnded: (ok: boolean) => void,
): (() => void) =>
  source.subscribe((event) => {
    if (event.type !== "job.ended" || event.outcome === "cancelled") return
    if (event.kind === "run" || event.kind === "sweep") onEnded(event.outcome === "done")
  })
