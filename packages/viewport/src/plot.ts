/**
 * The plot model: everything a result plot shows, decided once. The app viewport, its legend, the
 * headless PNG renderer and the server all draw from it, so they cannot disagree on which end is
 * red, where the scale starts, which number a callout prints or what a legend note says.
 * Pure: arrays in, a value out.
 */
import { formatFactor, formatNumber, type StaticResults } from "@loadpath/contracts"
import {
  bandT,
  type ColormapName,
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
  SINGULAR_SPOT,
  legendTitle,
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
  /** The study's target factor of safety; sets the factor-of-safety scale (2 when unset). */
  readonly targetSafetyFactor: number | null
  /** The summary's located extremes for this field ({@link summaryExtremes}). */
  readonly extremes: readonly SummaryExtreme[]
  /** The drawn deformation, or null for the undeformed shape. */
  readonly deformation: { readonly scale: number; readonly trueScale: boolean } | null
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
        readonly singularities: readonly V3[]
      }
    | { readonly field: Exclude<ResultFieldKey, SingularFieldKey>; readonly trusted: null }
  )

/** One line under the legend, with the mark that explains it. */
export interface PlotNote {
  readonly mark: "yield" | "target" | "hatch" | "above" | "none"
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
  /** Where each excluded singularity is, for its label. */
  readonly singularities: readonly V3[]
  /** The drawn deformation, as given; its scale is the one the renderers apply. */
  readonly deformation: PlotInput["deformation"]
}

/** The summary's located extremes for one field. */
export function summaryExtremes(
  field: ResultFieldKey,
  peaks: StaticResults["peaks"],
): SummaryExtreme[] {
  // Stress Max and safety factor Min are both where the part is weakest: one point, read once.
  const g = peaks.governing
  if (field === "safetyFactor") {
    const sf = peaks.safetyFactor.min
    return sf === null || g === null ? [] : [{ label: "Min", at: g.at, value: sf }]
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
function scale(input: PlotInput, lo: number, hi: number): LegendRange {
  if (input.field === "safetyFactor") return legendRange(lo, Math.max(2 * sfAnchor(input), 2 * lo))
  return input.field === "displacement" ? legendRange(0, hi) : legendRange(lo, hi)
}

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
  const range = scale(input, lo, hi)
  const span = range.max - range.min
  /** Position on the colour bar: 0 at range.min (bottom), 1 at range.max (top). */
  const along = (v: number) => (Number.isFinite(v) ? (v - range.min) / span : 0)
  /** Bar position → colormap coordinate: inverted fields (factor of safety) are red at the bottom. */
  const barColour = p.inverted ? (x: number) => clamp01(1 - x) : (x: number) => x
  /** Inverted fields clamp at both ends: above the range is "very safe", drawn blue, not grey. */
  const tOf = (v: number) => (p.inverted ? barColour(clamp01(along(v))) : Math.max(0, along(v)))
  const t = new Float32Array(values.length)
  let above = false
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0
    t[i] = tOf(v)
    if (along(v) > ABOVE_T && (trusted === null || trusted[i] === 1)) above = true
  }
  const format = legendFormat(range)
  const ticks = legendTicks(range)
    .map((value) => ({ value, t: along(value), label: format(value) }))
    .toSorted((a, b) => b.t - a.t)
  // A value (callout, hatch note) reads as it does in the verdict and the report; only the ticks
  // use the legend's scale format.
  const value = input.field === "safetyFactor" ? formatFactor : formatNumber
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
    input.field === "safetyFactor" && input.targetSafetyFactor !== null
      ? marker(input.targetSafetyFactor)
      : null
  const excluded = count > 0 && Number.isFinite(worst) ? { count, peak: worst } : null
  const notes: PlotNote[] = [
    ...(yieldMark === null
      ? []
      : [
          {
            mark: "yield" as const,
            text: `Yield ${formatNumber(yieldMark.value)}${yieldMark.where === "inside" ? "" : ` ${yieldMark.where} scale`}`,
          },
        ]),
    ...(target === null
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
            text: `Hatched: ${SINGULAR_SPOT.toLowerCase()}, ${value(excluded.peak)} excluded`,
          },
        ]),
    ...(!above
      ? []
      : p.inverted
        ? [{ mark: "none" as const, text: `Above ${formatNumber(range.max)}: shown blue` }]
        : [{ mark: "above" as const, text: "Above scale" }]),
    ...(input.deformation === null
      ? []
      : [
          {
            mark: "none" as const,
            text: input.deformation.trueScale
              ? "Deformation scale 1, true scale"
              : `Deformation scale ${formatNumber(input.deformation.scale)}`,
          },
        ]),
  ]
  return {
    field: input.field,
    heading: legendTitle(input.field),
    unit: p.shortUnit,
    values,
    range,
    inverted: p.inverted,
    t,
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
    singularities: input.trusted === null ? [] : input.singularities,
    deformation: input.deformation,
  }
}

const BAR_STEPS = 120

/**
 * CSS stops for the legend bar, bottom to top (`linear-gradient(0deg, …)`), sampled through the
 * model's `barColour` so the app's bar is the PNG's bar. `bands` quantises like the shader.
 */
export function plotBarCss(model: PlotModel, name: ColormapName, bands: number | null): string {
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
