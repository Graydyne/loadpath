import type { CompareMode } from "@loadpath/contracts"
import { RESULT_FIELD_PRESENTATION } from "./fields"
import { type PlotInput, type PlotModel, plotModel } from "./plot"

/*
 * Two runs on one scale: the app's compare view and the side-by-side picture both build their two
 * plots here, so the shared legend range (and the difference plot) cannot differ between them.
 */

/** What a shared scale says under the legend, in place of "Scale set, not automatic". */
export const SHARED_SCALE_NOTE = "One scale for both runs"

/**
 * The one legend range of two runs' automatic plots: the span of both. Null when the person set
 * the range (a limit or numbers), which already means the same for both runs.
 */
export function sharedRange(
  a: Pick<PlotModel, "range" | "rangeSource">,
  b: Pick<PlotModel, "range" | "rangeSource">,
): { readonly min: number; readonly max: number } | null {
  if (a.rangeSource !== "auto" || b.rangeSource !== "auto") return null
  return { min: Math.min(a.range.min, b.range.min), max: Math.max(a.range.max, b.range.max) }
}

/** A plot drawn on the shared range: it says so, instead of "Scale set, not automatic". */
export const onSharedScale = (model: PlotModel): PlotModel => ({
  ...model,
  rangeSource: "auto",
  notes: [
    ...model.notes.filter((n) => n.text !== "Scale set, not automatic"),
    { mark: "none", text: SHARED_SCALE_NOTE },
  ],
})

/** Both runs' plots on one legend range ({@link sharedRange}). */
export function comparedPlots(
  previous: PlotInput,
  current: PlotInput,
): readonly [PlotModel, PlotModel] {
  const a = plotModel(previous)
  const b = plotModel(current)
  const range = sharedRange(a, b)
  if (range === null) return [a, b]
  return [
    onSharedScale(plotModel({ ...previous, range })),
    onSharedScale(plotModel({ ...current, range })),
  ]
}

/** The fields a difference plot can show. */
export type DifferenceField = "vonMises" | "displacement" | "safetyFactor"

const DIFFERENCE_WORDS: { readonly [F in DifferenceField]: string } = {
  vonMises: "von Mises stress",
  displacement: "displacement",
  safetyFactor: "factor of safety",
}

/**
 * This run minus the previous one, node by node, on this run's mesh (the caller checks that the
 * meshes are the same): a diverging scale with zero in the middle, red where the value rose.
 * Where either run's stress is not trusted the change is hatched, as the stress is.
 */
export function differencePlot(input: {
  readonly field: DifferenceField
  readonly current: Float32Array
  readonly previous: Float32Array
  readonly positions: Float32Array
  /** 1 where both runs trust the value; null for a field that is always real (displacement). */
  readonly trusted: Uint8Array | null
  readonly deformation: PlotInput["deformation"]
}): PlotModel {
  const values = new Float32Array(input.current.length)
  for (let i = 0; i < values.length; i++)
    values[i] = (input.current[i] ?? 0) - (input.previous[i] ?? 0)
  const p = RESULT_FIELD_PRESENTATION[input.field]
  const model = plotModel({
    field: "principalMax",
    values,
    positions: input.positions,
    yieldStrength: null,
    targetSafetyFactor: null,
    extremes: [],
    deformation: input.deformation,
    trusted: input.trusted ?? new Uint8Array(values.length).fill(1),
    singularities: [],
  })
  const quantity = DIFFERENCE_WORDS[input.field]
  return {
    ...model,
    // Titles name the field compared; the diverging scale stays (`scheme`).
    field: input.field,
    heading:
      p.shortUnit === null ? `Change in ${quantity}` : `Change in ${quantity} (${p.shortUnit})`,
    unit: p.shortUnit,
    notes: [
      ...model.notes.filter((n) => n.text !== RESULT_FIELD_PRESENTATION.principalMax.note),
      { mark: "none", text: "This run minus the previous one: red higher, blue lower" },
    ],
  }
}

/** The compare modes, in the words a menu or a reply uses. */
export const COMPARE_WORDS: { readonly [M in CompareMode]: string } = {
  "side-by-side": "Side by side",
  difference: "Difference",
}
