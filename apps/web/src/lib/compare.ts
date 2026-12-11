import type { PreviousResultsSnapshot, ResultSummary } from "@loadpath/contracts"
import {
  type DifferenceField,
  RESULT_FIELD_PRESENTATION,
  differencePlot,
  onSharedScale,
  sharedRange,
} from "@loadpath/viewport"
import type { ResultScene } from "../state/scene-loader"
import { type Plot, type PlotField, type PlotView, plotField } from "./plot"

/*
 * The compare view's plots: both runs on one legend range (`sharedRange`, the same rule the
 * side-by-side PNG uses), or this run minus the previous one.
 */

/** A run as the compare view draws it: its fields and its summary. */
export interface ComparedRun {
  readonly scene: ResultScene
  readonly summary: ResultSummary
}

/** Both runs' plots on one scale; null when either run has no such field. */
export function comparedFields(
  plot: Plot,
  previous: ComparedRun,
  current: ComparedRun,
  view: PlotView,
): { readonly previous: PlotField; readonly current: PlotField } | null {
  const of = (run: ComparedRun, v: PlotView) => plotField(plot, run.scene, run.summary, v)
  const [a, b] = [of(previous, view), of(current, view)]
  if (a === null || b === null) return null
  const range = sharedRange(a.model, b.model)
  if (range === null) return { previous: a, current: b }
  const shared = (run: ComparedRun): PlotField | null => {
    const f = of(run, { ...view, range })
    return f === null ? null : { ...f, model: onSharedScale(f.model) }
  }
  const [p, c] = [shared(previous), shared(current)]
  return p === null || c === null ? null : { previous: p, current: c }
}

const DIFFERENCE_PLOTS: { readonly [P in Plot]?: DifferenceField } = {
  vonMises: "vonMises",
  displacement: "displacement",
  safetyFactor: "safetyFactor",
  belowTarget: "safetyFactor",
}

const valuesOf = (field: DifferenceField, r: ResultScene): Float32Array | null =>
  r.stress === null
    ? null
    : field === "vonMises"
      ? r.stress.vonMises
      : field === "displacement"
        ? r.stress.displacementMagnitude
        : r.stress.safetyFactor

/**
 * What the middle of the compare view says while it draws no runs; null when there is no earlier
 * run (the banner already says so, and nothing is loading).
 */
export function compareWaiting(
  plot: Plot | null,
  previous: PreviousResultsSnapshot | null,
): string | null {
  if (previous === null) return null
  if (plot === null) return "Show a result plot to compare the two runs."
  if (previous.skin === null)
    return "The previous run's result fields were not kept, to save memory; only its numbers were, above."
  return "Loading the previous run's results."
}

/** Why the Difference choice is off, in a sentence; null when it can be drawn. */
export function differenceBlocked(
  plot: Plot | null,
  previous: PreviousResultsSnapshot,
): string | null {
  if (previous.comparison.differenceUnavailable !== null)
    return previous.comparison.differenceUnavailable
  if (plot === null || DIFFERENCE_PLOTS[plot] === undefined)
    return "A difference is drawn for von Mises stress, displacement or the factor of safety. Show one of those."
  return null
}

/** This run minus the previous one on this run's mesh; null when the field is missing. */
export function differenceField(
  plot: Plot,
  previous: ResultScene,
  current: ResultScene,
  view: PlotView,
): PlotField | null {
  const field = DIFFERENCE_PLOTS[plot]
  if (field === undefined) return null
  const [before, now] = [valuesOf(field, previous), valuesOf(field, current)]
  if (before === null || now === null || before.length !== now.length) return null
  if (current.stress === null || previous.stress === null) return null
  const [was, is] = [previous.stress.trusted, current.stress.trusted]
  const trusted =
    field === "displacement" ? null : is.map((t, i) => (t === 1 && was[i] === 1 ? 1 : 0))
  const model = differencePlot({
    field,
    current: now,
    previous: before,
    positions: current.surface.positions,
    trusted,
    deformation: view.deformation ?? null,
  })
  const hatched = model.hatched
  return {
    plot,
    model,
    trusted: Float32Array.from(now, (_, i) => (hatched?.[i] === 1 ? 0 : 1)),
    unit: RESULT_FIELD_PRESENTATION[field].shortUnit ?? "",
    valueAt: (i) => (now[i] ?? 0) - (before[i] ?? 0),
    trustedAt: (i) => hatched?.[i] !== 1,
  }
}
