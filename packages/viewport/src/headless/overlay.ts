import { type Rgb, TWO_TONE } from "../colormap"
import type { PlotModel } from "../plot"
import type { V3, ViewBasis } from "./camera"
import { drawText, type FontSet, measureText } from "./font"
import {
  circlePoints,
  fillConvex,
  fillRect,
  type Point,
  type Rgb8,
  type RgbImage,
  roundRectPoints,
  strokeLine,
} from "./image"
import type { Theme } from "./theme"

/** Layout units scale with pixel density (1 for normal images, 2 for very large ones). */
export interface OverlayContext {
  readonly img: RgbImage
  readonly fonts: FontSet
  readonly theme: Theme
  readonly d: number
}

export function fillBackground(img: RgbImage, theme: Theme) {
  const { width: W, height: H, data } = img
  for (let y = 0; y < H; y++) {
    const t = H > 1 ? y / (H - 1) : 0
    // Ease so most of the frame stays near the darker tone, like the UI viewport.
    const e = t * t * (3 - 2 * t)
    const r = theme.bgTop[0] + (theme.bgBottom[0] - theme.bgTop[0]) * e
    const g = theme.bgTop[1] + (theme.bgBottom[1] - theme.bgTop[1]) * e
    const b = theme.bgTop[2] + (theme.bgBottom[2] - theme.bgTop[2]) * e
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3
      data[o] = r
      data[o + 1] = g
      data[o + 2] = b
    }
  }
}

/** Title block at the top left. Returns the y below it. */
export function drawTitleBlock(
  ctx: OverlayContext,
  title: string | undefined,
  lines: readonly string[],
): number {
  const { img, fonts, theme, d } = ctx
  let y = 18 * d
  if (title) {
    y += fonts.semibold.ascent - 2 * d
    drawText(img, fonts.semibold, title, 20 * d, y, theme.text)
    y += 8 * d
  }
  for (const line of lines) {
    y += fonts.sans.ascent - 1 * d
    drawText(img, fonts.sans, line, 20 * d, y, theme.text)
    y += 4 * d
  }
  return y
}

export interface LegendSpec {
  readonly plot: PlotModel
  /** RGBA colormap table (`colormapTable`). */
  readonly lut: Uint8Array
  readonly top: number
}

/** Diagonal grey stripes: the treatment for excluded singular regions, on the part and in keys. */
export const hatchColor = (theme: Theme, x: number, y: number, period: number): Rgb8 =>
  Math.floor((x + y) / (period / 2)) % 2 === 0 ? theme.excludedA : theme.excludedB

function fillHatch(img: RgbImage, x: number, y: number, w: number, h: number, ctx: OverlayContext) {
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      img.blend(Math.round(x + i), Math.round(y + j), hatchColor(ctx.theme, i, j, 6 * ctx.d), 1)
}

const NOTE_STEP = 18

const rgb8 = (c: Rgb): Rgb8 => [c[0] * 255, c[1] * 255, c[2] * 255]

/** A note's colour swatch: the above-scale grey, or a below-target view's two colours. */
const swatch = (mark: "above" | "below" | "meets", theme: Theme): Rgb8 =>
  mark === "above" ? theme.above : rgb8(TWO_TONE[mark])

/** SolidWorks-style vertical legend at the left edge. Returns its right edge in pixels. */
export function drawLegend(ctx: OverlayContext, spec: LegendSpec): number {
  const { img, fonts, theme, d } = ctx
  const x = 30 * d
  const barW = 18 * d
  let y = spec.top + 10 * d
  const { plot } = spec
  drawText(img, fonts.semibold, plot.heading, 20 * d, y + fonts.semibold.ascent - 3 * d, theme.text)
  y += fonts.semibold.ascent + 14 * d

  const reserveBottom = 24 * d + plot.notes.length * NOTE_STEP * d
  const barH = Math.max(80 * d, Math.min(img.height - y - reserveBottom, img.height * 0.6))
  const n = spec.lut.length / 4
  for (let j = 0; j < barH; j++) {
    const t = plot.barColour(1 - j / Math.max(1, barH - 1))
    const li = Math.round(t * (n - 1)) * 4
    const c: Rgb8 = [spec.lut[li] ?? 0, spec.lut[li + 1] ?? 0, spec.lut[li + 2] ?? 0]
    for (let i = 0; i < barW; i++) img.blend(Math.round(x + i), Math.round(y + j), c, 1)
  }
  strokeRect(img, x, y, barW, barH, theme.panelBorder, d)

  let labelRight = x + barW
  for (const tick of plot.ticks) {
    const ty = y + (barH - 1) * (1 - tick.t)
    fillRect(img, x + barW, Math.round(ty), 4 * d, d, theme.muted)
    const end = drawText(img, fonts.numbers, tick.label, x + barW + 8 * d, ty + 4 * d, theme.text)
    labelRight = Math.max(labelRight, end)
  }

  // The yield strength and the target factor of safety share one mark: a red arrow at the bar.
  for (const marker of [plot.yield, plot.target]) {
    if (marker === null) continue
    const my = y + (barH - 1) * (1 - marker.t)
    const tip = x - 2 * d
    fillConvex(
      img,
      [
        [tip, my],
        [tip - 10 * d, my - 6 * d],
        [tip - 10 * d, my + 6 * d],
      ],
      theme.fail,
    )
  }
  let ly = y + barH + 22 * d
  for (const note of plot.notes) {
    const sx = x - 2 * d
    if (note.mark === "yield" || note.mark === "target")
      fillConvex(
        img,
        [
          [x + 8 * d, ly - 4 * d],
          [sx, ly - 10 * d],
          [sx, ly + 2 * d],
        ],
        theme.fail,
      )
    else if (note.mark === "hatch") {
      fillHatch(img, sx, ly - 9 * d, 10 * d, 10 * d, ctx)
      strokeRect(img, sx, ly - 9 * d, 10 * d, 10 * d, theme.panelBorder, d)
    } else if (note.mark === "above" || note.mark === "below" || note.mark === "meets") {
      fillRect(img, sx, ly - 9 * d, 10 * d, 10 * d, swatch(note.mark, theme))
      strokeRect(img, sx, ly - 9 * d, 10 * d, 10 * d, theme.panelBorder, d)
    }
    const tx = note.mark === "none" ? sx : x + 14 * d
    labelRight = Math.max(labelRight, drawText(img, fonts.sans, note.text, tx, ly, theme.text))
    ly += NOTE_STEP * d
  }
  return labelRight + 16 * d
}

function strokeRect(img: RgbImage, x: number, y: number, w: number, h: number, c: Rgb8, t: number) {
  fillRect(img, x - t, y - t, w + 2 * t, t, c)
  fillRect(img, x - t, y + h, w + 2 * t, t, c)
  fillRect(img, x - t, y, t, h, c)
  fillRect(img, x + w, y, t, h, c)
}

/** A rounded label box with a hairline border. */
function labelBox(ctx: OverlayContext, x: number, y: number, w: number, h: number) {
  const { img, theme, d } = ctx
  fillConvex(img, roundRectPoints(x - d, y - d, w + 2 * d, h + 2 * d, 5 * d), theme.panelBorder)
  fillConvex(img, roundRectPoints(x, y, w, h, 4 * d), theme.panel, 0.94)
}

/**
 * "Max 245.3 MPa" / "Min 1.44" callouts with leader lines. `occupied` holds rectangles to avoid
 * (legend, title, earlier labels).
 */
export function drawCallout(
  ctx: OverlayContext,
  at: Point,
  text: string,
  marker: Rgb8,
  occupied: { x: number; y: number; w: number; h: number }[],
  prefer: Point,
  covered: (x: number, y: number) => boolean,
) {
  const { img, fonts, theme, d } = ctx
  const padX = 7 * d
  const w = Math.ceil(measureText(fonts.numbers, text)) + padX * 2
  const h = 22 * d
  const dirs: Point[] = [
    prefer,
    [-prefer[0], prefer[1]],
    [prefer[0], -prefer[1]],
    [-prefer[0], -prefer[1]],
  ]
  const candidates = [1, 1.8, 2.8].flatMap((k) => dirs.map(([x, y]) => [x * k, y * k] as const))
  let best: { x: number; y: number; cost: number } | undefined
  for (const [dx, dy] of candidates) {
    const cx = at[0] + dx * 46 * d
    const cy = at[1] + dy * 34 * d
    let bx = dx >= 0 ? cx : cx - w
    let by = cy - h / 2
    bx = Math.min(Math.max(bx, 8 * d), img.width - w - 8 * d)
    by = Math.min(Math.max(by, 8 * d), img.height - h - 8 * d)
    let cost = 0
    for (const r of occupied) {
      const ox = Math.max(0, Math.min(bx + w, r.x + r.w) - Math.max(bx, r.x))
      const oy = Math.max(0, Math.min(by + h, r.y + r.h) - Math.max(by, r.y))
      cost += ox * oy * 4
    }
    // Prefer empty background over covering the part, and shorter leaders.
    const step = 4 * d
    for (let yy = by; yy < by + h; yy += step)
      for (let xx = bx; xx < bx + w; xx += step) if (covered(xx, yy)) cost += step * step
    cost += Math.hypot(dx, dy) * 120 * d * d
    if (!best || cost < best.cost) best = { x: bx, y: by, cost }
  }
  if (!best) return
  const bx = best.x
  const by = best.y
  const anchor: Point = [
    Math.min(Math.max(at[0], bx), bx + w),
    Math.min(Math.max(at[1], by), by + h),
  ]
  strokeLine(img, at, anchor, 1.25 * d, theme.text, 0.85)
  fillConvex(img, circlePoints(at[0], at[1], 5 * d, 20), theme.panel)
  fillConvex(img, circlePoints(at[0], at[1], 3.6 * d, 20), marker)
  labelBox(ctx, bx, by, w, h)
  drawText(img, fonts.numbers, text, bx + padX, by + 15 * d, theme.text)
  occupied.push({ x: bx, y: by, w, h })
}

/** Swatch key for setup views: what the green, magenta and blue marks mean. */
export function drawKey(ctx: OverlayContext, entries: readonly { label: string; color: Rgb8 }[]) {
  const { img, fonts, theme, d } = ctx
  let y = img.height - 20 * d - (entries.length - 1) * 20 * d
  for (const e of entries) {
    fillConvex(img, roundRectPoints(20 * d, y - 9 * d, 12 * d, 12 * d, 3 * d), e.color)
    drawText(img, fonts.sans, e.label, 40 * d, y + 1 * d, theme.text)
    y += 20 * d
  }
}

/** Plain lines at the bottom left (no swatches). Returns the rectangle they cover. */
export function drawNotes(ctx: OverlayContext, lines: readonly string[]) {
  const { img, fonts, theme, d } = ctx
  const top = img.height - 20 * d - (lines.length - 1) * 18 * d - 12 * d
  let y = img.height - 20 * d - (lines.length - 1) * 18 * d
  let right = 0
  for (const line of lines) {
    right = Math.max(right, drawText(img, fonts.numbers, line, 20 * d, y, theme.muted))
    y += 18 * d
  }
  return { x: 0, y: top, w: right + 8 * d, h: img.height - top }
}

/** Axis triad and view name at the bottom right. */
export function drawTriad(ctx: OverlayContext, basis: ViewBasis, label: string) {
  const { img, fonts, theme, d } = ctx
  const ox = img.width - 44 * d
  const oy = img.height - 40 * d
  const len = 24 * d
  const axes: { v: V3; c: Rgb8; name: string }[] = [
    { v: [1, 0, 0], c: theme.axes[0], name: "X" },
    { v: [0, 1, 0], c: theme.axes[1], name: "Y" },
    { v: [0, 0, 1], c: theme.axes[2], name: "Z" },
  ]
  const proj = axes.map((a) => ({
    ...a,
    x: a.v[0] * basis.right[0] + a.v[1] * basis.right[1] + a.v[2] * basis.right[2],
    y: -(a.v[0] * basis.up[0] + a.v[1] * basis.up[1] + a.v[2] * basis.up[2]),
    z: a.v[0] * basis.toward[0] + a.v[1] * basis.toward[1] + a.v[2] * basis.toward[2],
  }))
  proj.sort((a, b) => a.z - b.z)
  for (const a of proj) {
    const ex = ox + a.x * len
    const ey = oy + a.y * len
    if (Math.hypot(a.x, a.y) > 0.15) strokeLine(img, [ox, oy], [ex, ey], 2 * d, a.c)
    // An axis pointing at the viewer gets its label beside the origin.
    const short = Math.hypot(a.x, a.y) <= 0.15
    const lx = short ? ox - 9 * d : ox + a.x * (len + 9 * d)
    const ly = short ? oy + 9 * d : oy + a.y * (len + 9 * d)
    const w = measureText(fonts.sans, a.name)
    drawText(img, fonts.sans, a.name, lx - w / 2, ly + 4.5 * d, a.c)
  }
  fillConvex(img, circlePoints(ox, oy, 2.4 * d, 12), theme.muted)
  const w = measureText(fonts.sans, label)
  drawText(img, fonts.sans, label, ox - 40 * d - w, oy + 4 * d + len * 0.4, theme.muted)
}
