import { type ResultSummary, staticResultsOf } from "@loadpath/contracts"
import {
  plotModel,
  RESULT_FIELD_PRESENTATION,
  summaryExtremes,
  type PlotInput,
  type PlotModel,
  type ResultFieldKey,
} from "@loadpath/viewport"
import type { ResultScene } from "../state/scene-loader"

export type Plot = ResultFieldKey

/**
 * The shared plot model (`@loadpath/viewport` `plotModel`, the same one the PNG renderer draws)
 * plus what the browser needs on top: the trust attribute for the shader and lookups for probes.
 */
export interface PlotField {
  readonly plot: Plot
  readonly model: PlotModel
  /** Per skin vertex, 1 where the value is real, 0 inside an excluded singular region. */
  readonly trusted: Float32Array
  /** Unit for probe readouts, "" for a dimensionless field. */
  readonly unit: string
  /** Raw value at a skin vertex, for probes. */
  readonly valueAt: (vertex: number) => number
  /** False inside an excluded singular region. */
  readonly trustedAt: (vertex: number) => boolean
}

const values = (plot: Plot, r: ResultScene): Float32Array | null =>
  plot === "vonMises"
    ? r.vonMises
    : plot === "displacement"
      ? r.displacementMagnitude
      : r.safetyFactor

/**
 * The active plot of a run. Null when the run has no such field (no yield strength → no factor
 * of safety).
 */
export function plotField(
  plot: Plot,
  r: ResultScene,
  summary: ResultSummary,
  deformation: PlotInput["deformation"],
): PlotField | null {
  const v = values(plot, r)
  // Stress and displacement plots read a static solve's peaks; other types draw their own fields.
  const stat = staticResultsOf(summary)
  if (v === null || stat === null) return null
  const common = {
    values: v,
    positions: r.surface.positions,
    yieldStrength: stat.limits.yield,
    targetSafetyFactor: stat.peaks.safetyFactor.target,
    extremes: summaryExtremes(plot, stat.peaks),
    deformation,
  }
  const model =
    plot === "displacement"
      ? plotModel({ ...common, field: plot, trusted: null })
      : plotModel({
          ...common,
          field: plot,
          trusted: r.trusted,
          singularities: stat.singularities.map((s) => s.at),
        })
  const hatched = model.hatched
  return {
    plot,
    model,
    trusted: Float32Array.from(v, (_, i) => (hatched?.[i] === 1 ? 0 : 1)),
    unit: RESULT_FIELD_PRESENTATION[plot].shortUnit ?? "",
    valueAt: (i) => v[i] ?? 0,
    trustedAt: (i) => hatched?.[i] !== 1,
  }
}
