/**
 * Colormap and legend math shared by the browser viewport and the headless renderer.
 * Pure functions over numbers: no three.js, no DOM.
 */

import { formatNumber } from "@loadpath/contracts"

/** The colour maps a person chooses between for a contour (view.set colormap). */
export type UserColormap = "rainbow" | "turbo"
/**
 * Every colour table a renderer draws with: the person's choice, or the one a plot fixes
 * (`plotColormap`): "diverging" for principal stress, "twoTone" for the below-target view.
 */
export type ColormapName = UserColormap | "diverging" | "twoTone"
export type Rgb = readonly [number, number, number]

/** Value in [0, 1]. Construct with `unit()`, which clamps. */
export type Unit = number & { readonly __unit: true }

export const unit = (t: number): Unit =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand's one maker
  (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0) as Unit

/** SolidWorks-style rainbow: blue → cyan → green → yellow → red. */
const RAINBOW: readonly Rgb[] = [
  [0.0, 0.0, 1.0],
  [0.0, 0.5, 1.0],
  [0.0, 1.0, 1.0],
  [0.0, 1.0, 0.5],
  [0.0, 1.0, 0.0],
  [0.5, 1.0, 0.0],
  [1.0, 1.0, 0.0],
  [1.0, 0.5, 0.0],
  [1.0, 0.0, 0.0],
]

/** Google Turbo polynomial approximation (Mikhailov 2019). */
function turbo(t: number): Rgb {
  const r =
    0.13572138 +
    t *
      (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))))
  const g =
    0.09140261 +
    t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))))
  const b =
    0.1066733 +
    t *
      (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))))
  return [clamp01(r), clamp01(g), clamp01(b)]
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

function piecewise(stops: readonly Rgb[], t: Unit): Rgb {
  const last = stops.length - 1
  const x = t * last
  const i = Math.min(last - 1, Math.floor(x))
  const f = x - i
  const a = stops[i] ?? stops[0] ?? [0, 0, 0]
  const b = stops[i + 1] ?? a
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

/**
 * Compression blue, zero a light neutral, tension red: Moreland's cool-warm map ("Diverging
 * Color Maps for Scientific Visualization", ISVC 2009), so the sign reads before the size.
 */
const DIVERGING: readonly Rgb[] = [
  [0.23, 0.299, 0.754],
  [0.552, 0.69, 0.996],
  [0.866, 0.866, 0.866],
  [0.957, 0.604, 0.482],
  [0.706, 0.016, 0.15],
]

/** The below-target view: a neutral grey where the target is met, the fail red below it. */
export const TWO_TONE = {
  meets: [0.62, 0.635, 0.66] as Rgb,
  below: [0.898, 0.282, 0.302] as Rgb,
} as const

const SAMPLERS: { readonly [N in ColormapName]: (t: Unit) => Rgb } = {
  rainbow: (t) => piecewise(RAINBOW, t),
  turbo,
  diverging: (t) => piecewise(DIVERGING, t),
  // The upper half is the danger end, as on every scale (red at 1).
  twoTone: (t) => (t >= 0.5 ? TWO_TONE.below : TWO_TONE.meets),
}

export function sampleColormap(name: ColormapName, t: Unit): Rgb {
  return SAMPLERS[name](t)
}

/**
 * Quantise t into `bands` equal bands (SolidWorks "discrete" legend).
 * Each band takes the colour of its centre so the top and bottom bands are not clipped.
 */
export function bandT(t: Unit, bands: number): Unit {
  const n = Math.max(2, Math.round(bands))
  const i = Math.min(n - 1, Math.floor(t * n))
  return unit((i + 0.5) / n)
}

/** RGBA8 lookup table, `size` texels wide, for a 1D texture. */
export function colormapTable(name: ColormapName, size = 256): Uint8Array {
  const out = new Uint8Array(size * 4)
  for (let i = 0; i < size; i++) {
    const [r, g, b] = sampleColormap(name, unit(i / (size - 1)))
    out[i * 4] = Math.round(r * 255)
    out[i * 4 + 1] = Math.round(g * 255)
    out[i * 4 + 2] = Math.round(b * 255)
    out[i * 4 + 3] = 255
  }
  return out
}

/** CSS linear-gradient stops (bottom → top when used with `to top`). */
export function colormapCss(name: ColormapName, bands: number | null, steps = 24): string {
  const parts: string[] = []
  if (bands !== null) {
    const n = Math.max(2, Math.round(bands))
    for (let i = 0; i < n; i++) {
      const c = toCss(sampleColormap(name, bandT(unit((i + 0.5) / n), n)))
      parts.push(`${c} ${((i / n) * 100).toFixed(3)}%`, `${c} ${(((i + 1) / n) * 100).toFixed(3)}%`)
    }
  } else {
    for (let i = 0; i <= steps; i++) {
      parts.push(
        `${toCss(sampleColormap(name, unit(i / steps)))} ${((i / steps) * 100).toFixed(2)}%`,
      )
    }
  }
  return parts.join(", ")
}

export const toCss = ([r, g, b]: Rgb) =>
  `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`

/** A legend range. Construct with `legendRange` so min < max always holds. */
export interface LegendRange {
  readonly min: number
  readonly max: number
}

export function legendRange(min: number, max: number): LegendRange {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 }
  if (max - min > Math.abs(max) * 1e-9 && max > min) return { min, max }
  // A field that is zero everywhere (nothing moves) reads 0 … 1, not −1 … 1.
  if (max === 0 && min === 0) return { min: 0, max: 1 }
  const pad = Math.abs(max) * 0.01
  return { min: min - pad, max: max + pad }
}

export const normalise = (v: number, r: LegendRange): Unit => unit((v - r.min) / (r.max - r.min))

/**
 * Evenly spaced legend labels from max (first) to min (last), like the SolidWorks legend.
 * `count` includes both ends.
 */
export function legendTicks(r: LegendRange, count = 11): number[] {
  const n = Math.max(2, Math.round(count))
  return Array.from({ length: n }, (_, i) => r.max - ((r.max - r.min) * i) / (n - 1))
}

/** Formats every number shown with one legend: ticks, Max/Min callouts and the yield marker. */
export type LegendFormat = (v: number) => string

const group = (int: string) => int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")

/** `v` with `decimals` fixed decimals, grouped thousands and a true minus; never "−0.00". */
function withDecimals(v: number, decimals: number): string {
  const s = Math.abs(v).toFixed(decimals)
  const negative = v < 0 && Number(s) !== 0
  const [int, frac] = s.split(".")
  return `${negative ? "−" : ""}${group(int ?? "")}${frac !== undefined ? `.${frac}` : ""}`
}

const MAX_DECIMALS = 9

/**
 * The number format for a legend, chosen from its range so every label on the scale has the same
 * precision and notation: the fewest decimals that write every tick exactly (a 0–4 safety-factor
 * scale reads 4.0, 3.6 … 0.4), else 4 significant digits of the largest tick, and more when the
 * span is too narrow to tell ticks apart (100.0000 … 100.0010). Never exponent form, as
 * formatNumber: a big scale is grouped digits (2,500,000), a tiny one plain decimals (0.00050).
 * Shared by the app legend, its callouts and the PNG renderer. Prose numbers go through @loadpath/contracts `formatNumber` instead.
 */
export function legendFormat(range: LegendRange, ticks = 11): LegendFormat {
  const values = legendTicks(range, ticks)
  const maxAbs = Math.max(...values.map((v) => (Number.isFinite(v) ? Math.abs(v) : 0)))
  if (maxAbs === 0) return (v) => (v === 0 ? "0" : formatNumber(v))
  const scaled = values
  // The fewest decimals that write every tick exactly (0–4 reads 4.0, 3.6 … 0.4); ticks that are
  // not round numbers get 4 significant digits of the largest instead.
  const significant = Math.min(MAX_DECIMALS, Math.max(0, 3 - Math.floor(Math.log10(maxAbs))))
  const span = Math.max(...scaled) - Math.min(...scaled)
  const exact = (d: number) =>
    scaled.every((v) => Math.abs(Number(v.toFixed(d)) - v) <= span * 1e-9)
  let decimals = Array.from({ length: significant + 1 }, (_, d) => d).find(exact) ?? significant
  while (
    decimals < MAX_DECIMALS &&
    new Set(scaled.map((v) => withDecimals(v, decimals))).size < new Set(scaled).size
  )
    decimals += 1
  return (v) => (Number.isFinite(v) ? withDecimals(v, decimals) : "—")
}

/** The diagonal of the box around xyz positions: the part size the automatic scale reads. */
export function boxDiagonal(positions: Float32Array): number {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const v = positions[i] ?? 0
    const c = i % 3
    lo[c] = Math.min(lo[c] ?? v, v)
    hi[c] = Math.max(hi[c] ?? v, v)
  }
  const d = Math.hypot(...[0, 1, 2].map((c) => (hi[c] ?? 0) - (lo[c] ?? 0)))
  return Number.isFinite(d) && d > 0 ? d : 1
}

/** How a deformed shape is drawn: by this factor, chosen automatically or set. */
export interface Deformation {
  readonly scale: number
  readonly auto: boolean
}

/**
 * The factor a deformation setting draws with: "auto" is {@link autoDeformationScale}, a number
 * is itself (1 is the true scale).
 */
export const deformationOf = (
  setting: "auto" | number,
  maxDisplacement: number,
  modelDiagonal: number,
): Deformation =>
  setting === "auto"
    ? { scale: autoDeformationScale(maxDisplacement, modelDiagonal), auto: true }
    : { scale: setting, auto: false }

/**
 * SolidWorks-style automatic deformation scale: the largest displacement is drawn as a
 * fixed fraction of the model's bounding-box diagonal. Returns 1 when nothing moves.
 */
export function autoDeformationScale(
  maxDisplacement: number,
  modelDiagonal: number,
  fraction = 0.08,
): number {
  if (!(maxDisplacement > 0) || !(modelDiagonal > 0)) return 1
  const raw = (modelDiagonal * fraction) / maxDisplacement
  // Round to 3 significant digits so the label reads cleanly.
  const p = Math.pow(10, Math.floor(Math.log10(raw)) - 2)
  return Math.round(raw / p) * p
}
