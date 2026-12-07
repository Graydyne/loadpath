import { hiddenFrom, spotFrame, type Triangles } from "@loadpath/viewport"

/*
 * Where the camera goes to show the user a spot ("Show weakest spot", an agent's view.focus), and
 * the eased path there. Pure arithmetic in model coordinates (Z up); CameraRig maps it to three.js.
 */

type V3 = readonly [number, number, number]

/** A camera on an orbit: what it looks at, the unit direction from there to it, and its zoom. */
export interface Orbit {
  readonly target: V3
  readonly dir: V3
  readonly zoom: number
}

/** How long the camera takes to reach a spot. */
export const FOCUS_MS = 700

/** The part as the fit view frames it: its bounding sphere at `fill` of the screen's half. */
export interface WholePart {
  readonly centre: V3
  readonly radius: number
  readonly fill: number
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]

/** The normal of a triangle at the surface vertex nearest `at` (either side). */
function normalNear(part: Triangles, at: V3): V3 {
  const p = part.positions
  let best = 0
  let bestD = Infinity
  for (let i = 0; i * 3 < p.length; i++) {
    const d = Math.hypot(
      (p[i * 3] ?? 0) - at[0],
      (p[i * 3 + 1] ?? 0) - at[1],
      (p[i * 3 + 2] ?? 0) - at[2],
    )
    if (d < bestD) [best, bestD] = [i, d]
  }
  const ix = part.indices
  for (let t = 0; t + 2 < ix.length; t += 3) {
    if (ix[t] !== best && ix[t + 1] !== best && ix[t + 2] !== best) continue
    const v = (k: number): V3 => {
      const j = (ix[t + k] ?? 0) * 3
      return [p[j] ?? 0, p[j + 1] ?? 0, p[j + 2] ?? 0]
    }
    const [a, b, c] = [v(0), v(1), v(2)]
    const e1 = add(b, a, -1)
    const e2 = add(c, a, -1)
    const n: V3 = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ]
    if (Math.hypot(...n) > 0) return norm(n)
  }
  return [0, 0, 1]
}

/** Directions to try after the surface normal: the standard views, iso first. */
const FALLBACKS: readonly V3[] = [
  [1, -1, 0.8],
  [0, 0, 1],
  [0, 0, -1],
  [0, -1, 0],
  [0, 1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [-1, 1, -0.8],
]

/**
 * The orbit that shows `at` with the whole part still on screen (spotFrame), `current.zoom` being
 * the fit view's. The direction stays when the spot is already in sight; otherwise it is the
 * first that sees it of the surface normal leaned toward the current view, the normal itself and
 * the standard views.
 */
export function focusOrbit(part: Triangles, at: V3, current: Orbit, whole: WholePart): Orbit {
  const cur = norm(current.dir)
  const n = normalNear(part, at)
  const flip: V3 = [-n[0], -n[1], -n[2]]
  const candidates = [cur, norm(add(n, cur, 0.6)), norm(add(flip, cur, 0.6)), n, flip, ...FALLBACKS]
  const dir = candidates.find((d) => !hiddenFrom(part, at, d)) ?? cur
  const frame = spotFrame(whole.centre, whole.radius, at, whole.fill)
  return { target: frame.target, dir: norm(dir), zoom: current.zoom * frame.zoom }
}

const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/**
 * The direction `k` (0 to 1) of the way round the great circle from `a` to `b`, so the camera
 * keeps its distance and turns at an even rate. Opposite directions (Normal To pressed twice)
 * have no one circle: they go round one across the up axis (model Z, or X when looking along Z).
 */
function turnToward(a: V3, b: V3, k: number): V3 {
  const cos = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  if (cos > 1 - 1e-9) return b
  if (cos < -1 + 1e-9) {
    const across = norm(cross(a, Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]))
    const side = cross(across, a)
    const t = Math.PI * k
    return norm(
      add([a[0] * Math.cos(t), a[1] * Math.cos(t), a[2] * Math.cos(t)], side, Math.sin(t)),
    )
  }
  const angle = Math.acos(cos)
  const wa = Math.sin((1 - k) * angle) / Math.sin(angle)
  const wb = Math.sin(k * angle) / Math.sin(angle)
  return norm([a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb])
}

/** Ease in and out (cubic): the camera starts and lands gently. */
const ease = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

/** The pose at `t` (0 to 1) of the eased move from one orbit to another. */
export function orbitAt(from: Orbit, to: Orbit, t: number): Orbit {
  if (t <= 0) return from
  if (t >= 1) return to
  const k = ease(t)
  const lerp = (a: V3, b: V3): V3 => [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ]
  return {
    target: lerp(from.target, to.target),
    dir: turnToward(norm(from.dir), norm(to.dir), k),
    zoom: from.zoom * (to.zoom / from.zoom) ** k,
  }
}
