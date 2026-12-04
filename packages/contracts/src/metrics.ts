import { Schema } from "effect"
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
}).annotate({ identifier: "ResultMetrics" })
export type ResultMetrics = typeof ResultMetricsSchema.Type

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
  }
}
