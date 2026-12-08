import { GRID_WIDTH_CSS, type GridFrame, type GridView, gridAt } from "../grid"
import { type Rgb8, mix, type RgbImage } from "./image"
import type { Projection } from "./camera"

/**
 * The view a picture shows, as the grid reads it: the same `GridView` the app builds from its
 * camera (apps/web grid-view.ts). `width` and `height` are the picture's, in the projection's
 * pixels.
 */
export function gridViewOfProjection(
  p: Projection,
  width: number,
  height: number,
  floor: number,
): GridView {
  const { right: r, up: u, toward } = p.basis
  // The model point in the middle of the picture, on the view plane through the origin.
  const a = (width / 2 - p.offsetX) / p.scale
  const b = (p.offsetY - height / 2) / p.scale
  return {
    halfHeight: height / (2 * p.scale),
    target: [r[0] * a + u[0] * b, r[1] * a + u[1] * b, r[2] * a + u[2] * b],
    toward,
    floor,
  }
}

/** A plane seen this close to edge-on shows no grid (its pixels are infinitely long). */
const EDGE_ON = 1e-3

/**
 * Ink the grid onto the background, before the part is drawn over it: each pixel asks `gridAt`
 * how strongly it is inked, as the app's shader does. `px` is device pixels per CSS pixel.
 */
export function drawGrid(
  img: RgbImage,
  p: Projection,
  frame: GridFrame,
  colors: { readonly minor: Rgb8; readonly major: Rgb8 },
  px: number,
): void {
  const { right: r, up: u, toward: t } = p.basis
  if (Math.abs(t[2]) < EDGE_ON) return
  const widths = { minor: GRID_WIDTH_CSS.minor * px, major: GRID_WIDTH_CSS.major * px }
  // A pixel step along x or y moves the point on the plane by a fixed amount (orthographic).
  const along = (d: readonly [number, number, number], sign: number): [number, number] => {
    const step = (i: 0 | 1) => (sign * (d[i] - (t[i] * d[2]) / t[2])) / p.scale
    return [step(0), step(1)]
  }
  const [dxX, dxY] = along(r, 1)
  const [dyX, dyY] = along(u, -1)
  const fwX = Math.abs(dxX) + Math.abs(dyX)
  const fwY = Math.abs(dxY) + Math.abs(dyY)
  // The plane point under pixel (0.5, 0.5), then step.
  const a0 = (0.5 - p.offsetX) / p.scale
  const b0 = (p.offsetY - 0.5) / p.scale
  const q = [r[0] * a0 + u[0] * b0, r[1] * a0 + u[1] * b0, r[2] * a0 + u[2] * b0]
  const k = (frame.floor - (q[2] ?? 0)) / t[2]
  const x0 = (q[0] ?? 0) + t[0] * k
  const y0 = (q[1] ?? 0) + t[1] * k
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const gx = x0 + dxX * x + dyX * y
      const gy = y0 + dxY * x + dyY * y
      const ink = gridAt(frame, gx, gy, fwX, fwY, widths)
      if (ink.alpha > 0) img.blend(x, y, mix(colors.minor, colors.major, ink.major), ink.alpha)
    }
  }
}
