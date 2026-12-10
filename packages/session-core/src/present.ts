import type { Timeline } from "@loadpath/study"
import { setupKey } from "./last-run.ts"
import type { Core } from "./state.ts"

/*
 * The study moves to a new present (a setup change, a batch, a history move, an accepted
 * proposal). Results stay current across a change the solver does not see: a new name or a new
 * design goal leaves every number the run gave exactly as it was, so the run is not marked out of
 * date for it (setupKey leaves out the name, the history and the goal).
 */

/** Move the session's study to `timeline`, keeping up-to-date results up to date when they still are. */
export const moveTo = (core: Core, timeline: Timeline): void => {
  const before = core.timeline.present
  core.timeline = timeline
  const present = timeline.present
  const results = core.results
  if (present === before || results.state !== "fresh" || results.results.study !== before) return
  if (setupKey(present) !== setupKey(before)) return
  core.results = { state: "fresh", results: { ...results.results, study: present } }
}
