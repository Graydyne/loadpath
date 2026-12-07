/*
 * The ground grid under the part, as the app and the headless renderer both draw it: one rule for
 * its spacing, reach and fade, so the two pictures show the same grid.
 *
 * The spacing follows the zoom (1, 2 or 5 × 10ⁿ mm near a tenth of the view's half height, major
 * lines every five), two spacings cross-fade near a switch instead of popping, the grid fades out
 * from the middle of the view so its edge is never seen, and it reaches farther when its plane is
 * seen at a slant. Behaviour after SolidCraft's grid (crates/viewport/src/grid.rs, engine view.rs).
 *
 * Everything is in model space: Z up, millimetres, the grid on the plane z = floor.
 */

import type { V3 } from "./plot"

/** The minor and major spacing of the grid, mm. Major is always five minor. */
export interface GridStep {
  readonly minor: number
  readonly major: number
}

/** The smallest minor step: a view with no height still has a grid. */
const MIN_RAW = 1e-3

/**
 * The grid spacing for a view of the given half height (mm): the minor step is 1, 2 or 5 times a
 * power of ten near a tenth of it, the major five minor.
 */
export function gridStep(halfHeight: number): GridStep {
  const raw = Math.max(halfHeight / 10, MIN_RAW)
  const p = 10 ** Math.floor(Math.log10(raw))
  const m = raw / p
  const minor = m < 2 ? p : m < 5 ? 2 * p : 5 * p
  return { minor, major: minor * 5 }
}

/** Below this slant the plane counts as seen at this slant: a plane seen edge-on keeps a size. */
const MIN_SLANT = 0.25

const slanted = (slant: number) => Math.max(Math.abs(slant), MIN_SLANT)

/**
 * The grid's half size on its plane, a whole number of major steps: as far as the view is wide,
 * stretched as the plane is seen at a slant (`slant` is the cosine between the view direction and
 * the plane's normal).
 */
export function gridExtent(halfHeight: number, major: number, slant: number): number {
  const m = Math.max(major, MIN_RAW)
  const ext = Math.ceil((halfHeight * 3) / m) * m
  return Math.ceil(ext / slanted(slant) / m) * m
}

/** Where the grid dims (`start`) and is gone (`end`), as distances on its plane from its centre. */
export interface GridFade {
  readonly start: number
  readonly end: number
}

/**
 * The fade for a view of the given half height seen at `slant` over a grid of half size `ext`:
 * full strength near the middle of the view, gone before the grid's own edge.
 */
export function gridFade(halfHeight: number, slant: number, ext: number): GridFade {
  const reach = halfHeight / slanted(slant)
  const end = Math.min(2.2 * reach, ext)
  return { start: 0.6 * Math.min(reach, end), end }
}

/** How much of the grid is left at distance `d` from its centre: 1 inside `start`, 0 past `end`. */
export function fadeAlpha(fade: GridFade, d: number): number {
  if (!Number.isFinite(d)) return 0
  if (d <= fade.start) return 1
  if (d >= fade.end || fade.end <= fade.start) return 0
  return (fade.end - d) / (fade.end - fade.start)
}

/**
 * One spacing level the grid draws. `share` is its part of a cross-fade (the levels drawn at one
 * zoom add to 1); `own` is how strongly the lines only this level has are drawn.
 */
export interface GridLevel {
  readonly step: number
  readonly share: number
  readonly own: number
}

/** The width of the zoom cross-fade, in powers of ten of the half height (about ±19% of zoom). */
const LEVEL_BLEND = 0.15

const smoothstep = (x: number) => {
  const t = Math.min(Math.max(x, 0), 1)
  return t * t * (3 - 2 * t)
}

/**
 * The levels drawn at this zoom: one away from a spacing switch, two near it, cross-fading. Levels
 * that nest (1→2, 5→10) fade as their shares do. From 2 to 5, which do not nest, the finer level's
 * own lines fade out over the first half and the coarser level's fade in over the second, so the
 * two restless lattices are never seen together; the lines they share (every 10) stay throughout.
 */
export function gridLevels(halfHeight: number): readonly GridLevel[] {
  const { minor } = gridStep(halfHeight)
  const one = [{ step: minor, share: 1, own: 1 }]
  const raw = halfHeight / 10
  if (!Number.isFinite(raw) || raw <= MIN_RAW) return one
  const p = 10 ** Math.floor(Math.log10(minor) + 1e-9)
  const mantissa = Math.round(minor / p)
  const [finer, coarser] =
    mantissa < 1.5
      ? [minor * 0.5, minor * 2]
      : mantissa < 3.5
        ? [minor * 0.5, minor * 2.5]
        : [minor * 0.4, minor * 2]
  const half = LEVEL_BLEND / 2
  const l = Math.log10(raw)
  let lo: number
  let hi: number
  if (Math.log10(coarser) - l < half) [lo, hi] = [minor, coarser]
  else if (l - Math.log10(minor) < half && finer >= MIN_RAW * (1 - 1e-9)) [lo, hi] = [finer, minor]
  else return one
  const s = Math.min(Math.max((l - Math.log10(hi)) / LEVEL_BLEND + 0.5, 0), 1)
  const shareHi = smoothstep(s)
  const nested = Math.abs(hi / lo - Math.round(hi / lo)) < 1e-6
  const [ownLo, ownHi] = nested
    ? [1 - shareHi, shareHi]
    : [smoothstep(1 - 2 * s), smoothstep(2 * s - 1)]
  return [
    { step: lo, share: 1 - shareHi, own: ownLo },
    { step: hi, share: shareHi, own: ownHi },
  ].filter((g) => g.share > 0)
}

/** What the grid needs from a view: all in model space. */
export interface GridView {
  /** Half the picture's height on the view plane, mm. */
  readonly halfHeight: number
  /** The point the view looks at (the middle of the picture). */
  readonly target: V3
  /** Unit direction from the target toward the camera. */
  readonly toward: V3
  /** The grid's plane, z = floor: under the part as drawn. */
  readonly floor: number
}

/** A view's grid: everything a renderer needs to draw it, the same for the app and a PNG. */
export interface GridFrame {
  readonly levels: readonly GridLevel[]
  /** Where the fade is measured from, on the plane z = floor: the middle of the view. */
  readonly centre: readonly [number, number]
  readonly fade: GridFade
  /** Half size of the drawn square around `centre`; the grid is gone before it. */
  readonly extent: number
  readonly floor: number
}

/**
 * Where the view's axis meets the plane: the part of the plane in the middle of the picture. Seen
 * at a grazing slant it eases back toward the point under the target (the true intersection runs
 * off past the horizon), and it never lies beyond the grid's own reach.
 */
function gridCentre(view: GridView, ext: number): readonly [number, number] {
  const [tx, ty, tz] = view.target
  const [bx, by, bz] = view.toward
  const height = tz - view.floor
  const k = (-height * bz) / slanted(bz) ** 2
  let ax = bx * k
  let ay = by * k
  const len = Math.hypot(ax, ay)
  if (len > ext) {
    ax *= ext / len
    ay *= ext / len
  }
  return [tx + ax, ty + ay]
}

/** The grid drawn for a view: its levels, centre, fade and size. */
export function groundGrid(view: GridView): GridFrame {
  const { halfHeight } = view
  const slant = view.toward[2]
  const extent = gridExtent(halfHeight, gridStep(halfHeight).major, slant)
  return {
    levels: gridLevels(halfHeight),
    centre: gridCentre(view, extent),
    fade: gridFade(halfHeight, slant, extent),
    extent,
    floor: view.floor,
  }
}

/**
 * The grid's plane lies under the shape as drawn: below the lowest point of the part and of its
 * deformed shape (a result sags below the undeformed part), with a hair of clearance.
 */
export function floorBelow(
  positions: Float32Array,
  displacement: Float32Array | null,
  deform: number,
  diagonal: number,
  /** The model axis that points up in the view: Z, or Y for a part drawn Y up. */
  up: "y" | "z" = "z",
): number {
  let low = Infinity
  for (let i = up === "z" ? 2 : 1; i < positions.length; i += 3) {
    const z = positions[i] ?? 0
    const moved = z + deform * (displacement?.[i] ?? 0)
    low = Math.min(low, z, moved)
  }
  return (Number.isFinite(low) ? low : 0) - diagonal * 0.005
}

/** Line widths in device pixels: minor lines, major lines. */
export interface GridWidths {
  readonly minor: number
  readonly major: number
}

/** The widths SolidCraft draws at, in CSS pixels: thin minor lines, full-pixel major ones. */
export const GRID_WIDTH_CSS: GridWidths = { minor: 0.7, major: 1 }

/** How much of a pixel at `dist` pixels from a line's centre a line `width` pixels wide covers. */
const coverage = (dist: number, width: number) =>
  Math.min(Math.max(Math.min(dist + 0.5, width / 2) - Math.max(dist - 0.5, -width / 2), 0), 1)

/** Lines closer than this many pixels apart would alias; they fade out over the next few. */
const DENSE_PX = 2
const DENSE_FADE_PX = 4

/** One axis's line at a point: how strongly it is drawn (0..1) and how much of it is major. */
export interface GridInk {
  readonly alpha: number
  readonly major: number
}

const isMultiple = (x: number, step: number) => {
  const r = x / step
  return Math.abs(r - Math.round(r)) < 1e-3
}

const isMajor = (index: number) => ((Math.round(index) % 5) + 5) % 5 === 0

/**
 * The grid line across one axis at coordinate `x` (mm, from the plane's origin), for pixels `px`
 * mm wide along that axis. A line two levels share is drawn with their shares added, its look
 * blended from minor to major by them; a line only one level has, as strongly as that level's
 * own lines. This is the function the app's shader evaluates per pixel (three/grid.ts).
 */
export function gridInk(
  levels: readonly GridLevel[],
  x: number,
  px: number,
  widths: GridWidths,
): GridInk {
  let best: GridInk = { alpha: 0, major: 0 }
  const total = levels.reduce((a, l) => a + l.share, 0)
  for (const level of levels) {
    const k = Math.round(x / level.step)
    const at = k * level.step
    const other = levels.find((l) => l !== level)
    const shared = other !== undefined && isMultiple(at, other.step)
    const major =
      shared && other
        ? ((isMajor(k) ? level.share : 0) + (isMajor(at / other.step) ? other.share : 0)) / total
        : isMajor(k)
          ? 1
          : 0
    const weight = shared ? Math.min(1, total) : level.own
    const width = widths.minor + (widths.major - widths.minor) * major
    const spacing = level.step / px
    const dense = Math.min(Math.max((spacing - DENSE_PX) / DENSE_FADE_PX, 0), 1)
    const alpha = coverage(Math.abs(x - at) / px, width) * weight * dense
    if (alpha > best.alpha) best = { alpha, major }
  }
  return best
}

/**
 * The grid at a point (x, y) of its plane, for pixels `px` × `py` mm wide along x and y: how
 * strongly it is drawn there, faded from the middle of the view, and how much of it is major.
 */
export function gridAt(
  frame: GridFrame,
  x: number,
  y: number,
  px: number,
  py: number,
  widths: GridWidths,
): GridInk {
  const fade = fadeAlpha(frame.fade, Math.hypot(x - frame.centre[0], y - frame.centre[1]))
  if (fade <= 0) return { alpha: 0, major: 0 }
  const u = gridInk(frame.levels, x, px, widths)
  const v = gridInk(frame.levels, y, py, widths)
  const ink = u.alpha >= v.alpha ? u : v
  return { alpha: ink.alpha * fade, major: ink.major }
}
