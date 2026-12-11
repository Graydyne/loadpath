/**
 * The plot model: everything a result plot shows, decided once. The app viewport, its legend, the
 * headless PNG renderer and the server all draw from it, so they cannot disagree on which end is
 * red, where the scale starts, which number a callout prints or what a legend note says.
 * Pure: arrays in, a value out.
 */
import {
  formatFactor,
  formatNumber,
  formatPercent,
  formatRefinement,
  type LegendRangeSetting,
  type StaticResults,
} from "@loadpath/contracts"
import {
  bandT,
  type ColormapName,
  type Deformation,
  type UserColormap,
  legendFormat,
  type LegendFormat,
  legendRange,
  type LegendRange,
  legendTicks,
  sampleColormap,
  toCss,
  unit,
} from "./colormap"
import {
  hatchNote,
  type SingularStress,
  legendTitle,
  singularLabel,
  RESULT_FIELD_PRESENTATION,
  type FieldPresentation,
  type ResultFieldKey,
  type SingularFieldKey,
} from "./fields"

export type V3 = readonly [number, number, number]

/** A legend coordinate above this is "above scale" and drawn grey, by both renderers. */
export const ABOVE_T = 1.0005

/** A located extreme from the result summary: the numbers every surface quotes. */
export interface SummaryExtreme {
  readonly label: "Max" | "Min"
  readonly at: V3
  readonly value: number
}

interface PlotInputBase {
  /** One value per surface vertex. */
  readonly values: Float32Array
  /** xyz per surface vertex (undeformed), for anchoring callouts. */
  readonly positions: Float32Array
  /** The material's yield strength; marked on legends of stress fields. */
  readonly yieldStrength: number | null
  /** The study's target factor of safety; sets the factor-of-safety scale (1, yield, when unset). */
  readonly targetSafetyFactor: number | null
  /** The summary's located extremes for this field ({@link summaryExtremes}). */
  readonly extremes: readonly SummaryExtreme[]
  /** The drawn deformation, or null for the undeformed shape. */
  readonly deformation: Deformation | null
  /** Outline the undeformed shape over a deformed one (no effect undeformed). */
  readonly undeformed?: boolean
  /** The legend range asked for; "auto" when left out. A below-target plot keeps its own. */
  readonly range?: LegendRangeSetting
  /** The summary's share of the trusted volume below the target, for a below-target legend. */
  readonly belowTarget?: number | null
  /** Dim everything but the excluded singular regions. */
  readonly isolate?: boolean
}

/** An excluded singularity: where it is and its stress on the check's two meshes. */
export interface SingularSpotInput {
  readonly at: V3
  /** What every surface calls it, from its record (contracts singularName). */
  readonly name: string
  /** Null for a run saved before both meshes' stresses were kept. */
  readonly stress: SingularStress | null
}

/**
 * Stress and what derives from it are not real inside excluded singular regions, so those fields
 * must say which vertices are trusted (1) and where each singularity is.
 */
export type PlotInput = PlotInputBase &
  (
    | {
        readonly field: SingularFieldKey
        readonly trusted: Uint8Array
        readonly singularities: readonly SingularSpotInput[]
      }
    | { readonly field: Exclude<ResultFieldKey, SingularFieldKey>; readonly trusted: null }
  )

/** One line under the legend, with the mark that explains it. */
export interface PlotNote {
  readonly mark: "yield" | "target" | "hatch" | "above" | "below" | "meets" | "none"
  readonly text: string
}

export interface PlotTick {
  readonly value: number
  /** Position on the colour bar, 0 bottom … 1 top; values rise towards the top. */
  readonly t: number
  readonly label: string
}

export interface PlotMarker {
  readonly value: number
  readonly where: "inside" | "above" | "below"
  /** Position on the colour bar, clamped to it. */
  readonly t: number
}

export interface PlotCallout {
  readonly label: "Max" | "Min"
  /** The surface vertex nearest the summary's location, and where it is. */
  readonly vertex: number
  readonly at: V3
  /** "49.48 MPa", in the legend's digits. */
  readonly text: string
}

export interface PlotModel {
  readonly field: ResultFieldKey
  /** "von Mises (N/mm^2 (MPa))". */
  readonly heading: string
  /** "MPa", or null for a dimensionless field. */
  readonly unit: string | null
  readonly values: Float32Array
  readonly range: LegendRange
  /**
   * Low values are the danger (factor of safety): red at the trusted minimum, blue at the
   * scale's cap and above. Already applied to `t` and `barColour`.
   */
  readonly inverted: boolean
  /** Per vertex, the colormap coordinate: 0 blue … 1 red; above {@link ABOVE_T} is above the scale. */
  readonly t: Float32Array
  /** The colormap coordinate of any value on this scale, as `t` holds for the vertices. */
  readonly tOf: (value: number) => number
  /** The colormap coordinate to draw at a position on the colour bar (0 bottom … 1 top). */
  readonly barColour: (position: number) => number
  /** Per vertex, 1 inside an excluded singular region (drawn hatched); null when none. */
  readonly hatched: Uint8Array | null
  /** Legend labels, top of the bar first. */
  readonly ticks: readonly PlotTick[]
  /** The legend's tick format; callouts and notes print values as the verdict does. */
  readonly format: LegendFormat
  /** How a callout, a probe or a note prints one value: as the verdict and the report do. */
  readonly formatValue: (value: number) => string
  readonly callouts: readonly PlotCallout[]
  /** The yield strength on a stress legend; `t` is its position on the bar. */
  readonly yield: PlotMarker | null
  /** The target factor of safety on its legend, marked like the yield. */
  readonly target: PlotMarker | null
  readonly notes: readonly PlotNote[]
  /** Excluded singular regions: how many vertices, and their worst (not real) value. */
  readonly excluded: { readonly count: number; readonly peak: number } | null
  /** Each excluded singularity and its label: "The edge of the fixed support, left out: 118 → 152 MPa when refined". */
  readonly singularities: readonly { readonly at: V3; readonly label: string }[]
  /** The drawn deformation, as given; its scale is the one the renderers apply. */
  readonly deformation: PlotInput["deformation"]
  /** Draw the undeformed shape's outline over the deformed one. */
  readonly undeformed: boolean
  /** The colour scale's kind; {@link plotColormap} picks the table. */
  readonly scheme: FieldPresentation["scheme"]
  /** Where the legend range came from: the values, the field's limit, or numbers given. */
  readonly rangeSource: "auto" | "limit" | "set"
  /** Every trusted fragment dimmed toward the part grey, the hatched regions left in colour. */
  readonly isolate: boolean
}

/** The colour table a plot is drawn with: the person's map, unless the plot fixes its own. */
export const plotColormap = (
  model: Pick<PlotModel, "scheme">,
  chosen: UserColormap,
): ColormapName => (model.scheme === "sequential" ? chosen : model.scheme)

/** The summary's located extremes for one field. */
export function summaryExtremes(
  field: ResultFieldKey,
  peaks: StaticResults["peaks"],
  /** The summary's trusted peak plastic strain (a fraction), for the plastic strain plot. */
  plastic: { readonly at: V3; readonly value: number } | null = null,
): SummaryExtreme[] {
  // The plastic strain plot is drawn in percent; its peak is the summary's, a fraction.
  if (field === "plasticStrain")
    return plastic === null ? [] : [{ label: "Max", at: plastic.at, value: plastic.value * 100 }]
  // Stress Max and safety factor Min are both where the part is weakest: one point, read once.
  const g = peaks.governing
  // A signed principal stress has no located extreme in the summary, nor has the mesh before a
  // solve: their callers locate their own, or the legend says the range. A heat field's extremes
  // are the heat solve's (heatExtremes), never a stress solve's.
  if (
    field === "principalMax" ||
    field === "principalMin" ||
    field === "meshQuality" ||
    field === "damage" ||
    field === "temperature" ||
    field === "heatFlux"
  )
    return []
  if (field === "safetyFactor" || field === "belowTarget") {
    const sf = peaks.safetyFactor.min
    return sf === null || g === null ? [] : [{ label: "Min", at: g.at, value: sf }]
  }
  if (field === "vonMisesElement" || field === "error") {
    const max = peaks[field]
    return max === undefined ? [] : [{ label: "Max", at: max.at, value: max.value }]
  }
  const p = peaks[field]
  const maxAt = field === "vonMises" ? g?.at : peaks.displacement.at
  return [
    ...(p.value === null || maxAt === undefined
      ? []
      : [{ label: "Max" as const, at: maxAt, value: p.value }]),
    ...(p.min === null ? [] : [{ label: "Min" as const, at: p.min.at, value: p.min.value }]),
  ]
}

/** The heat fields: what a heat solve publishes on the result skin. */
export type HeatFieldKey = "temperature" | "heatFlux"

/** A located value, as the result summary states one. */
interface Located {
  readonly value: number
  readonly at: V3
}

/**
 * A steady heat solve's located extremes, as its summary states them (thermal, and the heat
 * half of thermal stress): the temperature's range and the heat flux's peak.
 */
export interface HeatPeaks {
  readonly temperature: { readonly max: Located; readonly min: Located }
  readonly heatFlux: { readonly max: Located }
}

/** The summary's located extremes for a heat field. */
export function heatExtremes(field: HeatFieldKey, peaks: HeatPeaks): SummaryExtreme[] {
  if (field === "heatFlux") return [{ label: "Max", ...peaks.heatFlux.max }]
  return [
    { label: "Max", ...peaks.temperature.max },
    { label: "Min", ...peaks.temperature.min },
  ]
}

/**
 * The extremes of the values drawn, where no summary locates them (an instant of a transient
 * run): the largest and smallest finite value and their vertices.
 */
export function valueExtremes(values: Float32Array, positions: Float32Array): SummaryExtreme[] {
  let [lo, hi] = [-1, -1]
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? Number.NaN
    if (!Number.isFinite(v)) continue
    if (lo < 0 || v < (values[lo] ?? 0)) lo = i
    if (hi < 0 || v > (values[hi] ?? 0)) hi = i
  }
  if (hi < 0) return []
  const at = (i: number): V3 => [
    positions[i * 3] ?? 0,
    positions[i * 3 + 1] ?? 0,
    positions[i * 3 + 2] ?? 0,
  ]
  return [
    { label: "Max", at: at(hi), value: values[hi] ?? 0 },
    { label: "Min", at: at(lo), value: values[lo] ?? 0 },
  ]
}

function nearestVertex(positions: Float32Array, at: V3): number {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i * 3 < positions.length; i++) {
    const d = Math.hypot(
      (positions[i * 3] ?? 0) - at[0],
      (positions[i * 3 + 1] ?? 0) - at[1],
      (positions[i * 3 + 2] ?? 0) - at[2],
    )
    if (d < bestD) [best, bestD] = [i, d]
  }
  return best
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** The factor of safety the scale's cap follows: the study's target, else 1 (yield). */
const sfAnchor = (input: PlotInput) => input.targetSafetyFactor ?? 1

/**
 * The legend range. Factor of safety runs from its trusted minimum (the red end, as SolidWorks
 * scales from the minimum) up to max(2 × target, 2 × minimum): far-from-critical areas would
 * otherwise stretch the scale until everything near the weakest spot is one colour (SolidWorks
 * caps at 100 for the same reason). Displacement starts at 0; other fields span their trusted
 * values.
 */
function autoScale(input: PlotInput, p: FieldPresentation, lo: number, hi: number): LegendRange {
  // The target sits in the middle of a two-colour scale, so the split falls at it.
  if (p.scheme === "twoTone") return legendRange(0, 2 * sfAnchor(input))
  if (input.field === "safetyFactor") return legendRange(lo, Math.max(2 * sfAnchor(input), 2 * lo))
  // Quality tops out at 1 (ideal); the scale keeps 0 in view so a poor mesh reads as poor.
  if (input.field === "meshQuality") return legendRange(Math.min(0, lo), 1)
  // A signed stress keeps zero in the middle, so the neutral colour means no stress.
  if (p.scheme === "diverging") {
    const m = Math.max(Math.abs(lo), Math.abs(hi))
    return legendRange(-m, m)
  }
  return input.field === "displacement" ? legendRange(0, hi) : legendRange(lo, hi)
}

/** The range a "limit" setting asks for, or null when the field or the run has no such limit. */
function limitScale(input: PlotInput, p: FieldPresentation, auto: LegendRange): LegendRange | null {
  const y = input.yieldStrength
  const of: { readonly [L in NonNullable<FieldPresentation["limit"]>]: () => LegendRange | null } =
    {
      yield: () => (y === null ? null : legendRange(auto.min < y ? auto.min : 0, y)),
      yieldBothWays: () => (y === null ? null : legendRange(-y, y)),
      target: () => legendRange(0, sfAnchor(input)),
    }
  return p.limit === null ? null : of[p.limit]()
}

/** Numbers given for the range; one left out stays automatic. Never empty or upside down. */
function setScale(bounds: { readonly min?: number; readonly max?: number }, auto: LegendRange) {
  const span = auto.max - auto.min
  const top = bounds.max ?? auto.max
  const min = bounds.min ?? (auto.min < top ? auto.min : top - span)
  const max = bounds.max ?? (auto.max > min ? auto.max : min + span)
  return legendRange(Math.min(min, max), Math.max(min, max))
}

/** The legend range and where it came from: the setting when it applies, else the values. */
function scale(
  input: PlotInput,
  p: FieldPresentation,
  lo: number,
  hi: number,
): { readonly range: LegendRange; readonly source: PlotModel["rangeSource"] } {
  const auto = autoScale(input, p, lo, hi)
  const setting = input.range ?? "auto"
  if (p.scheme === "twoTone" || setting === "auto") return { range: auto, source: "auto" }
  if (setting === "limit") {
    const limit = limitScale(input, p, auto)
    return limit === null ? { range: auto, source: "auto" } : { range: limit, source: "limit" }
  }
  return { range: setScale(setting, auto), source: "set" }
}

/** "Scale ends at yield": what a limit range was set to, in words. */
const LIMIT_NOTE: {
  readonly [L in NonNullable<FieldPresentation["limit"]>]: (input: PlotInput) => string
} = {
  yield: () => "Scale ends at yield",
  yieldBothWays: () => "Scale runs from −yield to yield",
  target: (input) =>
    input.targetSafetyFactor === null ? "Scale ends at 1, yield" : "Scale ends at the target",
}

/** "Deformation ×120, automatic": the scale a deformed shape is drawn at, always said. */
export const deformationNote = (d: Deformation): string =>
  `Deformation ×${formatNumber(d.scale)}${d.auto ? ", automatic" : d.scale === 1 ? ", true scale" : ""}`

export function plotModel(input: PlotInput): PlotModel {
  const p: FieldPresentation = RESULT_FIELD_PRESENTATION[input.field]
  const { values } = input
  const trusted = input.trusted
  let lo = Infinity
  let hi = -Infinity
  let count = 0
  let worst = p.inverted ? Infinity : -Infinity
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0
    if (!Number.isFinite(v)) continue
    if (trusted !== null && trusted[i] !== 1) {
      count += 1
      worst = p.inverted ? Math.min(worst, v) : Math.max(worst, v)
      continue
    }
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  }
  if (!Number.isFinite(lo)) [lo, hi] = [0, 1]
  const { range, source } = scale(input, p, lo, hi)
  const span = range.max - range.min
  /** Position on the colour bar: 0 at range.min (bottom), 1 at range.max (top). */
  const along = (v: number) => (Number.isFinite(v) ? (v - range.min) / span : 0)
  /** Bar position → colormap coordinate: inverted fields (factor of safety) are red at the bottom. */
  const barColour = p.inverted ? (x: number) => clamp01(1 - x) : (x: number) => x
  /** Inverted fields clamp at both ends: above the range is "very safe", drawn blue, not grey. */
  const tOf = (v: number) => (p.inverted ? barColour(clamp01(along(v))) : Math.max(0, along(v)))
  const t = new Float32Array(values.length)
  let above = false
  let below = false
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0
    t[i] = tOf(v)
    if (trusted !== null && trusted[i] !== 1) continue
    if (along(v) > ABOVE_T) above = true
    if (along(v) < -(ABOVE_T - 1)) below = true
  }
  /** "276 MPa": a scale value with the field's unit, as a note prints it. */
  const withUnit = (v: number) =>
    p.shortUnit === null ? formatNumber(v) : `${formatNumber(v)} ${p.shortUnit}`
  const isolate = input.isolate === true && count > 0
  const format = legendFormat(range)
  // A two-colour scale has one value that matters: the target it splits at.
  const tickValues = p.scheme === "twoTone" ? [sfAnchor(input)] : legendTicks(range)
  const tickLabel = p.scheme === "twoTone" ? formatNumber : format
  const ticks = tickValues
    .map((value) => ({ value, t: along(value), label: tickLabel(value) }))
    .toSorted((a, b) => b.t - a.t)
  // A value (callout, hatch note) reads as it does in the verdict and the report; only the ticks
  // use the legend's scale format.
  const value = p.inverted ? formatFactor : formatNumber
  const shown: readonly ("max" | "min")[] = p.callouts
  const callouts = input.extremes
    .filter((e) => shown.includes(e.label === "Max" ? "max" : "min"))
    .map((e): PlotCallout => {
      const vertex = nearestVertex(input.positions, e.at)
      const ps = input.positions
      return {
        label: e.label,
        vertex,
        at: [ps[vertex * 3] ?? 0, ps[vertex * 3 + 1] ?? 0, ps[vertex * 3 + 2] ?? 0],
        text: p.shortUnit === null ? value(e.value) : `${value(e.value)} ${p.shortUnit}`,
      }
    })
  const y = p.yieldMarker ? input.yieldStrength : null
  const where = (v: number): "inside" | "above" | "below" =>
    v > range.max ? "above" : v < range.min ? "below" : "inside"
  const marker = (v: number): PlotMarker => ({ value: v, where: where(v), t: clamp01(along(v)) })
  const yieldMark = y === null ? null : marker(y)
  const target =
    (input.field === "safetyFactor" || input.field === "belowTarget") &&
    input.targetSafetyFactor !== null
      ? marker(input.targetSafetyFactor)
      : null
  const excluded = count > 0 && Number.isFinite(worst) ? { count, peak: worst } : null
  const notes: PlotNote[] = [
    // The below-target view leads with its answer: how much of the part fails the target.
    ...(p.scheme === "twoTone" ? targetNotes(input) : []),
    ...(yieldMark === null
      ? []
      : [
          {
            mark: "yield" as const,
            text: `Yield ${formatNumber(yieldMark.value)}${yieldMark.where === "inside" ? "" : ` ${yieldMark.where} scale`}`,
          },
        ]),
    // The below-target view's first line already names the target.
    ...(target === null || p.scheme === "twoTone"
      ? []
      : [
          {
            mark: "target" as const,
            text: `Target ${formatNumber(target.value)}${target.where === "inside" ? "" : ` ${target.where} scale`}`,
          },
        ]),
    ...(excluded === null
      ? []
      : [
          {
            mark: "hatch" as const,
            // From the singularity records, never the hatched vertices' own extreme: the legend,
            // the callouts and the verdict say one name and one number.
            text: hatchNote(input.field, input.trusted === null ? [] : input.singularities),
          },
        ]),
    ...(!above || p.scheme === "twoTone"
      ? []
      : p.inverted
        ? [{ mark: "none" as const, text: `Above ${formatNumber(range.max)}: shown blue` }]
        : [
            {
              mark: "above" as const,
              text: `Above ${withUnit(range.max)}${source === "limit" && p.limit === "yield" ? ", yield" : ""}`,
            },
          ]),
    ...(!below || source === "auto"
      ? []
      : [
          {
            mark: "none" as const,
            text: `Below ${withUnit(range.min)}: shown ${p.inverted ? "red" : "blue"}`,
          },
        ]),
    ...(source === "limit" && p.limit !== null
      ? [{ mark: "none" as const, text: LIMIT_NOTE[p.limit](input) }]
      : source === "set"
        ? [{ mark: "none" as const, text: "Scale set, not automatic" }]
        : []),
    ...(p.note === null ? [] : [{ mark: "none" as const, text: p.note }]),
    ...(input.deformation === null
      ? []
      : [{ mark: "none" as const, text: deformationNote(input.deformation) }]),
    ...(input.deformation !== null && input.undeformed === true
      ? [{ mark: "none" as const, text: "Outline: the undeformed shape" }]
      : []),
    ...(isolate ? [{ mark: "none" as const, text: "Dimmed: all but the sharp corners" }] : []),
  ]
  return {
    field: input.field,
    heading: legendTitle(input.field),
    unit: p.shortUnit,
    values,
    range,
    inverted: p.inverted,
    t,
    tOf,
    barColour,
    hatched: trusted !== null && count > 0 ? trusted.map((f) => (f === 1 ? 0 : 1)) : null,
    ticks,
    format,
    formatValue: value,
    callouts,
    yield: yieldMark,
    target,
    notes,
    excluded,
    singularities:
      input.trusted === null
        ? []
        : input.singularities.map((x) => ({
            at: x.at,
            label:
              x.stress === null
                ? singularLabel(x.name)
                : `${singularLabel(x.name)}: ${formatRefinement(x.stress)}`,
          })),
    deformation: input.deformation,
    undeformed: input.deformation !== null && input.undeformed === true,
    scheme: p.scheme,
    rangeSource: source,
    isolate,
  }
}

/** The below-target legend's two lines: how much of the part fails the target, and the rest. */
function targetNotes(input: PlotInput): PlotNote[] {
  const target = input.targetSafetyFactor
  const split =
    target === null ? "Below 1, yield (no target set)" : `Below target ${formatNumber(target)}`
  const share = input.belowTarget
  return [
    {
      mark: "below",
      text:
        share === null || share === undefined
          ? split
          : `${split}: ${formatPercent(share * 100)} of the volume`,
    },
    { mark: "meets", text: target === null ? "At or above yield" : "Meets the target" },
  ]
}

const BAR_STEPS = 120

/**
 * CSS stops for the legend bar, bottom to top (`linear-gradient(0deg, …)`), sampled through the
 * model's `barColour` so the app's bar is the PNG's bar. `bands` quantises like the shader.
 */
export function plotBarCss(model: PlotModel, chosen: UserColormap, bands: number | null): string {
  const name = plotColormap(model, chosen)
  const colour = (position: number) => {
    const t = unit(model.barColour(position))
    return toCss(sampleColormap(name, bands === null ? t : bandT(t, bands)))
  }
  return Array.from({ length: BAR_STEPS }, (_, i) => {
    const [a, b] = [i / BAR_STEPS, (i + 1) / BAR_STEPS]
    const c = colour((a + b) / 2)
    return `${c} ${(a * 100).toFixed(3)}%, ${c} ${(b * 100).toFixed(3)}%`
  }).join(", ")
}
