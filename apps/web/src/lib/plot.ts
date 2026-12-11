import {
  type FosView,
  type ResultField,
  type ResultSummary,
  type StressMode,
  singularName,
  staticResultsOf,
  staticSummaryOf,
} from "@loadpath/contracts"
import {
  plotModel,
  RESULT_FIELD_PRESENTATION,
  summaryExtremes,
  type PlotInput,
  type PlotModel,
  type ResultFieldKey,
} from "@loadpath/viewport"
import type { MeshScene, ResultScene } from "../state/scene-loader"

/** What a plot draws: a field as its legend presents it (von Mises averaged or element). */
export type Plot = ResultFieldKey

/**
 * The field drawn for the plot the user chose: von Mises shows element (unaveraged) values when the
 * stress switch says so, the safety factor splits at the target when the below-target view is on;
 * each switch leaves every other plot alone.
 */
export const drawnPlot = (plot: ResultField, stress: StressMode, fos: FosView): Plot =>
  plot === "vonMises" && stress === "element"
    ? "vonMisesElement"
    : plot === "safetyFactor" && fos === "belowTarget"
      ? "belowTarget"
      : plot

/** How the person asked the plot drawn: the deformed shape, outline, legend range and isolate. */
export type PlotView = Pick<PlotInput, "deformation" | "undeformed" | "range" | "isolate">

/** Component `k` of three values per node (the principal stresses: 0 is P1, 2 is P3). */
export const principalComponent = (xyz: Float32Array, k: number): Float32Array =>
  Float32Array.from({ length: xyz.length / 3 }, (_, i) => xyz[i * 3 + k] ?? 0)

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

const values = (plot: Plot, r: ResultScene): Float32Array | null => {
  const of: { readonly [P in Plot]: Float32Array | null } = {
    vonMises: r.vonMises,
    vonMisesElement: r.vonMisesElement,
    displacement: r.displacementMagnitude,
    safetyFactor: r.safetyFactor,
    belowTarget: r.safetyFactor,
    error: r.error,
    principalMax: principalComponent(r.principal, 0),
    principalMin: principalComponent(r.principal, 2),
    // Mesh quality is a field of the mesh on its own (meshQualityField), never of a run.
    meshQuality: null,
    plasticStrain: r.plasticStrain,
  }
  return of[plot]
}

/**
 * The active plot of a run. Null when the run has no such field (no yield strength → no factor
 * of safety).
 */
export function plotField(
  plot: Plot,
  r: ResultScene,
  summary: ResultSummary,
  view: PlotView,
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
    extremes: summaryExtremes(
      plot,
      stat.peaks,
      staticSummaryOf(summary)?.nonlinear?.plasticStrain?.peak ?? null,
    ),
    belowTarget: stat.peaks.safetyFactor.belowTarget,
    ...view,
  }
  const model =
    plot === "displacement" || plot === "meshQuality"
      ? plotModel({ ...common, field: plot, trusted: null })
      : plotModel({
          ...common,
          field: plot,
          trusted: r.trusted,
          singularities: stat.singularities.map((s) => ({
            at: s.at,
            name: singularName(s),
            stress: s.stress,
          })),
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

/** The quality plot of the mesh mesh.generate made: worst element at each vertex, Min at the worst. */
export function meshQualityField(mesh: MeshScene): PlotField {
  const v = mesh.quality
  let worst = 0
  v.forEach((q, i) => {
    if (q < (v[worst] ?? 1)) worst = i
  })
  const p = mesh.surface.positions
  const at = [p[3 * worst] ?? 0, p[3 * worst + 1] ?? 0, p[3 * worst + 2] ?? 0] as const
  const model = plotModel({
    field: "meshQuality",
    values: v,
    positions: p,
    yieldStrength: null,
    targetSafetyFactor: null,
    extremes: [{ label: "Min", at, value: v[worst] ?? 1 }],
    deformation: null,
    trusted: null,
  })
  return {
    plot: "meshQuality",
    model,
    trusted: new Float32Array(v.length).fill(1),
    unit: "",
    valueAt: (i) => v[i] ?? 0,
    trustedAt: () => true,
  }
}
