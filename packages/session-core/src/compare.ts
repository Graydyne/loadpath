import {
  type LoadpathError,
  type MeshMatch,
  type PreviousResultsSnapshot,
  type RunComparison,
  commandText,
  compareRunBriefs,
  loadpathError,
  runBrief,
} from "@loadpath/contracts"
import { Effect, Result } from "effect"
import { setupKey } from "./last-run.ts"
import type { Solved } from "./services.ts"
import type { Core, KeptPrevious, Outcome, RunResults } from "./state.ts"

/*
 * Two runs side by side (results.compare, results.render compare, view.set compare): the last
 * good run and the good run before it, which the session keeps in `core.previous`. Only one
 * earlier run is kept: when a new run lands, the one before the last is released. Opening another
 * study drops both. A previous run whose fields would cost more than the budget keeps only its
 * numbers, so comparing never doubles the memory of a large model.
 */

/** What this module reads and writes of the session: the kept previous run. */
type Kept = Pick<Core, "previous">

/** Largest previous run (its published fields) the session keeps whole: 256 MiB. */
const PREVIOUS_FIELDS_BUDGET_BYTES = 256 * 1024 * 1024

/**
 * A new good run replaces `replaced` (the last good one, or null): that one becomes the previous
 * run, and the one before it is released.
 */
export const keepPrevious = (
  core: Kept,
  replaced: RunResults | null,
  budget = PREVIOUS_FIELDS_BUDGET_BYTES,
): void => {
  const older = core.previous
  if (older !== null && older.results !== replaced && older.fields === "kept")
    older.results.solved.release()
  if (replaced === null) {
    core.previous = null
    return
  }
  const fits = replaced.solved.bytes <= budget
  if (fits) {
    core.previous = { results: replaced, fields: "kept" }
    return
  }
  // Too large to keep twice: its blobs go, and nothing holds its fields any more.
  replaced.solved.release()
  core.previous = {
    results: { ...replaced, solved: numbersOnly(replaced.solved) },
    fields: "dropped",
  }
}

const fieldsDropped = (): LoadpathError =>
  loadpathError(
    "NoResults",
    "The previous run's result fields were not kept, to save memory; only its numbers were.",
    `Read the numbers with ${commandText({ cmd: "results.compare" })}.`,
  )

/** A run's summary and snapshot without its fields: every read of a field refuses. */
const numbersOnly = (solved: Solved): Solved => ({
  summary: solved.summary,
  snapshot: { ...solved.snapshot, skin: null, fields: null, volume: null },
  meshKey: solved.meshKey,
  bytes: 0,
  release: () => {},
  keep: () => null,
  probe: () => Result.fail(fieldsDropped()),
  render: () => Result.fail(fieldsDropped()),
  list: () => Result.fail(fieldsDropped()),
  export: () => Effect.fail(fieldsDropped()),
  report: () => Effect.fail(fieldsDropped()),
  converge: () => Effect.fail(fieldsDropped()),
})

/** Release every kept run's fields (another study is opened, so none of them relate to it). */
export const dropRuns = (core: Kept, kept: RunResults | null): void => {
  kept?.solved.release()
  if (core.previous?.fields === "kept") core.previous.results.solved.release()
  core.previous = null
}

const noPrevious = (): LoadpathError =>
  loadpathError(
    "NoResults",
    "There is no earlier run to compare with: Loadpath keeps the run before the last one once the study has been run twice.",
    `Change the study and run it again: ${commandText({ cmd: "study.run" })}; then compare.`,
  )

/** The run before the last one, with its fields (what a compare picture draws). */
export const previousRun = (core: Kept): Outcome<RunResults> => {
  const p = core.previous
  if (p === null) return Result.fail(noPrevious())
  return p.fields === "dropped" ? Result.fail(fieldsDropped()) : Result.succeed(p.results)
}

const meshMatch = (current: RunResults, previous: KeptPrevious): MeshMatch => {
  if (previous.fields === "dropped") return "dropped"
  if (current.solved.snapshot.skin === null || previous.results.solved.snapshot.skin === null)
    return "no-fields"
  return current.solved.meshKey === previous.results.solved.meshKey ? "same" : "different"
}

/** `current` against the kept previous run. */
const comparison = (current: RunResults, previous: KeptPrevious): RunComparison =>
  compareRunBriefs(
    runBrief(previous.results.solved.summary, previous.results.solved.snapshot.finishedAt),
    runBrief(current.solved.summary, current.solved.snapshot.finishedAt),
    {
      sameSetup: setupKey(previous.results.study) === setupKey(current.study),
      mesh: meshMatch(current, previous),
    },
  )

/** results.compare: the current results against the run before them. */
export const compareWith = (core: Kept, current: RunResults): Outcome<RunComparison> =>
  core.previous === null
    ? Result.fail(noPrevious())
    : Result.succeed(comparison(current, core.previous))

/** The comparison results.summary carries, when there is an earlier run; else undefined. */
export const comparedFor = (core: Kept, current: RunResults): RunComparison | undefined =>
  core.previous === null ? undefined : comparison(current, core.previous)

/** The previous run as the snapshot shows it (blobs null once dropped); null when there is none. */
export const previousSnapshot = (
  core: Kept,
  current: RunResults | null,
): PreviousResultsSnapshot | null => {
  const p = core.previous
  if (p === null || current === null) return null
  const s = p.results.solved.snapshot
  const kept = p.fields === "kept"
  return {
    finishedAt: s.finishedAt,
    summary: s.summary,
    skin: kept ? s.skin : null,
    fields: kept ? s.fields : null,
    comparison: comparison(current, p),
  }
}
