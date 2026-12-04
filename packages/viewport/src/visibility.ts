import type { V3 } from "./plot"

/*
 * Whether a point on the part's surface can be seen from a direction. The headless renderer
 * answers it from its depth buffer ("Max 49.36 MPa, hidden in this view"); the app has no depth
 * buffer on the CPU, so it asks this instead, with the same slack (1% of the part's size).
 */

export interface Triangles {
  /** xyz per vertex. */
  readonly positions: Float32Array
  /** Three vertex indices per triangle. */
  readonly indices: Uint32Array
}

/** How far in front of a point the part may be and still not hide it, as a share of its size. */
export const HIDDEN_SLACK = 0.01

/**
 * How to frame one spot (the weakest spot, a focused face) with the whole part still in view:
 * the app's camera on "Show weakest spot" and view.focus, and a render framed on the weakest
 * spot. The fit view shows the part's bounding sphere (`centre`, `radius`) at `fill` of the
 * view; the frame's `target` goes in the middle, `zoom` times closer than that fit. The spot is
 * centred, as close as keeps the sphere in view; a spot too near the edge for that is moved
 * toward the middle only as far as the part allows, at the fit's zoom.
 */
export function spotFrame(
  centre: V3,
  radius: number,
  at: V3,
  fill: number,
): { readonly target: V3; readonly zoom: number } {
  const off = [at[0] - centre[0], at[1] - centre[1], at[2] - centre[2]] as const
  const d = Math.hypot(off[0], off[1], off[2])
  const centred = radius / (fill * (d + radius))
  if (centred >= 1) return { target: at, zoom: centred }
  const s = (radius / fill - radius) / d
  return {
    target: [centre[0] + off[0] * s, centre[1] + off[1] * s, centre[2] + off[2] * s],
    zoom: 1,
  }
}

const diagonalOf = (p: Float32Array): number => {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) {
    const v = p[i] ?? 0
    const k = i % 3
    if (v < (lo[k] ?? 0)) lo[k] = v
    if (v > (hi[k] ?? 0)) hi[k] = v
  }
  return Math.hypot(
    (hi[0] ?? 0) - (lo[0] ?? 0),
    (hi[1] ?? 0) - (lo[1] ?? 0),
    (hi[2] ?? 0) - (lo[2] ?? 0),
  )
}

/**
 * True when the part covers `at` for a viewer looking from `toward` (the direction from the part
 * to an orthographic camera): some triangle crosses the ray from `at` toward the viewer further
 * than the slack from it. `diagonal` is the part's size, measured once by callers that ask often.
 */
export function hiddenFrom(
  part: Triangles,
  at: V3,
  toward: V3,
  diagonal: number = diagonalOf(part.positions),
): boolean {
  const len = Math.hypot(toward[0], toward[1], toward[2]) || 1
  const d = [toward[0] / len, toward[1] / len, toward[2] / len] as const
  const slack = diagonal * HIDDEN_SLACK
  const p = part.positions
  const ix = part.indices
  for (let t = 0; t + 2 < ix.length; t += 3) {
    const a = (ix[t] ?? 0) * 3
    const b = (ix[t + 1] ?? 0) * 3
    const c = (ix[t + 2] ?? 0) * 3
    const ax = p[a] ?? 0
    const ay = p[a + 1] ?? 0
    const az = p[a + 2] ?? 0
    // Möller–Trumbore, both windings.
    const e1x = (p[b] ?? 0) - ax
    const e1y = (p[b + 1] ?? 0) - ay
    const e1z = (p[b + 2] ?? 0) - az
    const e2x = (p[c] ?? 0) - ax
    const e2y = (p[c + 1] ?? 0) - ay
    const e2z = (p[c + 2] ?? 0) - az
    const hx = d[1] * e2z - d[2] * e2y
    const hy = d[2] * e2x - d[0] * e2z
    const hz = d[0] * e2y - d[1] * e2x
    const det = e1x * hx + e1y * hy + e1z * hz
    if (Math.abs(det) < 1e-12) continue
    const f = 1 / det
    const sx = at[0] - ax
    const sy = at[1] - ay
    const sz = at[2] - az
    const u = f * (sx * hx + sy * hy + sz * hz)
    if (u < 0 || u > 1) continue
    const qx = sy * e1z - sz * e1y
    const qy = sz * e1x - sx * e1z
    const qz = sx * e1y - sy * e1x
    const v = f * (d[0] * qx + d[1] * qy + d[2] * qz)
    if (v < 0 || u + v > 1) continue
    if (f * (e2x * qx + e2y * qy + e2z * qz) > slack) return true
  }
  return false
}
