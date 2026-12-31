import { Schema } from "effect"
import { type Motion, pastSmallMotion } from "./motion"
import { type ResultSummary, staticResultsOf } from "./results"

/**
 * The numbers a run is judged by, in one shape: `loadpath run --assert`, sweep rows, the sweep
 * CSV and the sweep table all read these, so a check cannot pass in one place and fail in another.
 */
export const ResultMetricsSchema = Schema.Struct({
  status: Schema.Literals(["ok", "warning", "refused"]),
  badge: Schema.Literals(["green", "amber", "red"]),
  pass: Schema.NullOr(Schema.Boolean),
  minSafetyFactor: Schema.NullOr(Schema.Finite),
  /** The peak von Mises stress, MPa; null when there is no trusted one (refused, or unconverged). */
  peakVonMises: Schema.NullOr(Schema.Finite),
  maxDisplacement: Schema.NullOr(Schema.Finite),
  singularities: Schema.Finite,
  /** Why no number here can be judged by, as a clause; null when they can. */
  unreliable: Schema.NullOr(Schema.String),
}).annotate({ identifier: "ResultMetrics" })
export type ResultMetrics = typeof ResultMetricsSchema.Type

/**
 * Why a run's numbers cannot be judged by: it moves further than its analysis can follow, or a
 * quality check failed. A study without criteria has no verdict but its numbers are fine, so this
 * is not the same as having no pass.
 */
export const unreliableBecause = (
  quality: ResultSummary["quality"],
  motion: Motion | null,
): string | null => {
  const share = pastSmallMotion(motion)
  if (share !== null)
    return `the part moves ${share} of its size, further than a linear analysis can follow`
  if (quality.badge !== "red") return null
  const failed = quality.checks.filter((c) => c.status === "fail").map((c) => c.message)
  return failed.length === 0 ? "a quality check failed" : failed.join(" ")
}

/**
 * The metrics of a run: what `--assert`, sweep rows and the sweep CSV read. The stress and
 * displacement numbers come from the run's static solve; a type without one has them null.
 */
export const metricsOf = (s: ResultSummary): ResultMetrics => {
  const solved = staticResultsOf(s)
  return {
    status: s.status,
    badge: s.quality.badge,
    pass: s.verdict.pass,
    minSafetyFactor: solved?.peaks.safetyFactor.min ?? null,
    // An unconverged peak is not a number to judge by: `run` and a sweep row both refuse it.
    peakVonMises: solved?.peaks.vonMises.trusted === true ? solved.peaks.vonMises.value : null,
    maxDisplacement: solved?.peaks.displacement.value ?? null,
    singularities: solved?.singularities.length ?? 0,
    unreliable: unreliableBecause(s.quality, s.verdict.motion),
  }
}
