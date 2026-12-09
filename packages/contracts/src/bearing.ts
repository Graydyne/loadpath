/*
 * The one rule for where a bearing load can push, shared by the study (which refuses a load its
 * faces cannot carry, at load.add and in study.check) and the solver (which builds the pressure).
 * Both decide from the same function, so a setup that passes check is never refused at run.
 */

/**
 * Largest share of a bearing force the solver allows along its hole's axis (0.01%): a bearing
 * load acts across the hole only. Float noise only: the study hands it a direction it has
 * already turned square to every hole's axis (BEARING_SQUARE_SNAP).
 */
export const BEARING_AXIAL_TOLERANCE = 1e-4

/**
 * How far off square to its hole's axis a bearing load's direction may be given, in radians
 * (2°): the study turns such a direction square to the axis and says so; past this it refuses.
 * Well above PRINTED_DIRECTION_ERROR, so an axis copied from a reply always gives a direction
 * that is accepted.
 */
export const BEARING_SQUARE_SNAP = (2 * Math.PI) / 180

/** A unit radial direction in the plane across the hole, with its area weight. */
export interface RadialPoint {
  readonly u: number
  readonly v: number
  readonly w: number
}

const BEARING_TOLERANCE = 1e-10
const BEARING_MAX_ITERATIONS = 100
/**
 * On part of a hole the pressure may be centred off the load direction, but by at most 45°: past
 * that the faces miss most of the contact zone and the pressure piles up at their edge (2x the
 * whole-hole peak at 45°, 8x as the load reaches the edge of a half hole).
 */
const BEARING_MAX_SKEW = Math.cos(Math.PI / 4)

/**
 * The in-plane vector a for which the contact pressure p = max(0, r·a) over the points has the
 * resultant t: Σ w r max(0, r·a) = t. That resultant is the gradient of the convex function
 * ½ Σ w max(0, r·a)² − t·a, so this is Newton's method with a backtracking line search on it.
 * Undefined when no such a exists: the points do not face the load, so pressure cannot carry it.
 */
const solveBearing = (
  points: readonly RadialPoint[],
  t: readonly [number, number],
): readonly [number, number] | undefined => {
  const tn = Math.hypot(t[0], t[1])
  const objective = (a0: number, a1: number) => {
    let f = 0
    for (const { u, v, w } of points) {
      const q = u * a0 + v * a1
      if (q > 0) f += 0.5 * w * q * q
    }
    return f - t[0] * a0 - t[1] * a1
  }
  // Start along t, scaled so the resultant has the right component along t.
  let c = 0
  for (const { u, v, w } of points) {
    const q = (u * t[0] + v * t[1]) / tn
    if (q > 0) c += w * q * q
  }
  if (!(c > 0)) return undefined
  let a0 = t[0] / c
  let a1 = t[1] / c
  for (let iteration = 0; iteration < BEARING_MAX_ITERATIONS; iteration++) {
    let [g0, g1, h00, h01, h11] = [-t[0], -t[1], 0, 0, 0]
    for (const { u, v, w } of points) {
      const q = u * a0 + v * a1
      if (q <= 0) continue
      g0 += w * u * q
      g1 += w * v * q
      h00 += w * u * u
      h01 += w * u * v
      h11 += w * v * v
    }
    if (Math.hypot(g0, g1) <= BEARING_TOLERANCE * tn) return [a0, a1]
    const det = h00 * h11 - h01 * h01
    if (!(det > 1e-14 * (h00 + h11) ** 2)) return undefined
    const d0 = -(h11 * g0 - h01 * g1) / det
    const d1 = -(h00 * g1 - h01 * g0) / det
    const f0 = objective(a0, a1)
    const slope = g0 * d0 + g1 * d1
    let step = 1
    while (step > 1e-12 && objective(a0 + step * d0, a1 + step * d1) > f0 + 1e-4 * step * slope) {
      step /= 2
    }
    a0 += step * d0
    a1 += step * d1
  }
  return undefined
}

/**
 * The pressure direction a (in the u, v plane) that carries `t` on `points`, or undefined when the
 * points do not face the load closely enough (see BEARING_MAX_SKEW): pressure there cannot carry it.
 */
export const bearingPressure = (
  points: readonly RadialPoint[],
  t: readonly [number, number],
): readonly [number, number] | undefined => {
  const a = solveBearing(points, t)
  return a === undefined ||
    a[0] * t[0] + a[1] * t[1] < BEARING_MAX_SKEW * Math.hypot(a[0], a[1]) * Math.hypot(t[0], t[1])
    ? undefined
    : a
}
