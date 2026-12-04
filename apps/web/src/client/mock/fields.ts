import type { Vec3 } from "@loadpath/contracts"
import { type BracketParams, bracketHoles } from "./bracket"

/**
 * Believable (not exact) linear-static fields for the L-bracket, from a curved-beam model
 * along the bracket's mid-surface plus local stress concentrations. Good enough to make
 * the UI honest to look at: smooth, high at the inside corner and holes, bending of the base.
 *
 * Points, forces and displacements are in the part's frame; the beam works in the build's local
 * frame (bracket.ts), where the upright is the wall at x = 0..t and the base runs along +x.
 */
export interface LoadCase {
  /** Total applied force, N. */
  readonly force: Vec3
  /** Where it acts (load faces' centroid), mm. */
  readonly at: Vec3
  /** Centroid of the supported faces, mm. */
  readonly support: Vec3
  /** MPa */
  readonly E: number
}

export interface FieldModel {
  /** von Mises, MPa. `h` is the local mesh size; it bounds a singular peak like a real mesh. */
  vonMises(p: Vec3, h: number): number
  displacement(p: Vec3): Vec3
  /** Distance from the sharp inside corner line in the XZ plane (Infinity when filleted). */
  cornerDistance(p: Vec3): number
  readonly nominalCornerStress: number
}

/** Smoothstep of x between a and b. */
const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

const swapXY = (p: Vec3): Vec3 => [p[1], p[0], p[2]]

export function createFieldModel(g: BracketParams, world: LoadCase): FieldModel {
  const local = beamModel(g, {
    ...world,
    force: swapXY(world.force),
    at: swapXY(world.at),
    support: swapXY(world.support),
  })
  return {
    nominalCornerStress: local.nominalCornerStress,
    cornerDistance: (p) => local.cornerDistance(swapXY(p)),
    vonMises: (p, h) => local.vonMises(swapXY(p), h),
    displacement: (p) => swapXY(local.displacement(swapXY(p))),
  }
}

function beamModel(g: BracketParams, lc: LoadCase): FieldModel {
  const { t, r, W, H } = g
  const I = (W * t ** 3) / 12
  const A = W * t
  const sCorner = H - t / 2

  // Map a point to (s along the mid-surface, d through-thickness offset).
  const toBeam = (x: number, z: number): { s: number; d: number } =>
    z - t / 2 > x - t / 2 ? { s: H - z, d: x - t / 2 } : { s: sCorner + (x - t / 2), d: z - t / 2 }
  const centre = (s: number): [number, number] =>
    s <= sCorner ? [t / 2, H - s] : [t / 2 + (s - sCorner), t / 2]
  const tangent = (s: number): [number, number] => (s <= sCorner ? [0, -1] : [1, 0])

  const sLoad = toBeam(lc.at[0], lc.at[2]).s
  const sSup = toBeam(lc.support[0], lc.support[2]).s
  const lo = Math.min(sLoad, sSup)
  const hi = Math.max(sLoad, sSup)
  // Moment (CCW in XZ) of the applied force about the mid-surface point at s, faded in
  // over the support and load patches so it rises smoothly instead of stepping.
  const moment = (s: number) => {
    const [cx, cz] = centre(s)
    const m = (lc.at[0] - cx) * lc.force[2] - (lc.at[2] - cz) * lc.force[0]
    const fade = smooth(lo - 6, lo + 8, s) * (1 - smooth(hi - 4, hi + 3, s))
    return m * fade
  }
  const axial = (s: number) => {
    const [tx, tz] = tangent(s)
    const inSpan = s > lo - 4 && s < hi + 3 ? 1 : 0
    return ((lc.force[0] * tx + lc.force[2] * tz) / A) * inSpan
  }
  const shear = (s: number) => {
    const [tx, tz] = tangent(s)
    const inSpan = s > lo - 4 && s < hi + 3 ? 1 : 0
    return Math.abs(lc.force[0] * -tz + lc.force[2] * tx) * inSpan
  }

  // Integrate rotation and mid-surface displacement from the support outward.
  const N = 600
  const sMax = sCorner + (g.L - t / 2)
  const ds = sMax / N
  const theta = new Float64Array(N + 1)
  const ux = new Float64Array(N + 1)
  const uz = new Float64Array(N + 1)
  const i0 = Math.round(sSup / ds)
  const EI = lc.E * I
  for (const dir of [1, -1]) {
    let th = 0
    let x = 0
    let z = 0
    for (let i = i0; dir > 0 ? i < N : i > 0; i += dir) {
      const s = i * ds
      // Only bend toward the load; beyond the support the part is held.
      const towardLoad = dir > 0 ? sLoad > sSup : sLoad < sSup
      const k = towardLoad ? moment(s) / EI : 0
      th += k * ds * dir
      const [tx, tz] = tangent(s)
      x += th * -tz * ds * dir
      z += th * tx * ds * dir
      theta[i + dir] = th
      ux[i + dir] = x
      uz[i + dir] = z
    }
  }
  const sample = (arr: Float64Array, s: number) => {
    const f = Math.min(N, Math.max(0, s / ds))
    const i = Math.floor(f)
    const a = arr[i] ?? 0
    const b = arr[Math.min(N, i + 1)] ?? a
    return a + (b - a) * (f - i)
  }

  // The upright's holes run along local x, the base's along z.
  const holes = bracketHoles(g).map((h) =>
    h.axis === 1
      ? { c: [0, h.center[0], h.center[2]] as Vec3, axis: 0, R: h.d / 2, kt: 1.4 }
      : { c: [h.center[1], h.center[0], 0] as Vec3, axis: 2, R: h.d / 2, kt: 1.6 },
  )

  const nominalAt = (s: number) => (Math.abs(moment(s)) * (t / 2)) / I
  const nominalCornerStress = nominalAt(sCorner + t / 2 + r)

  const cornerDistance = (p: Vec3) => (r > 0 ? Infinity : Math.hypot(p[0] - t, p[2] - t))

  return {
    nominalCornerStress,
    cornerDistance,
    vonMises(p, h) {
      const { s, d } = toBeam(p[0], p[2])
      const sigma = (-moment(s) * d) / I + axial(s)
      const tau = ((1.5 * shear(s)) / A) * Math.max(0, 1 - ((2 * d) / t) ** 2)
      let vm = Math.sqrt(sigma * sigma + 3 * tau * tau)

      // Inside corner.
      const surfaceStress = nominalAt(Math.max(sCorner, Math.min(sMax, s)))
      if (r > 0) {
        const dc = Math.abs(Math.hypot(p[0] - (t + r), p[2] - (t + r)) - r)
        const kt = 1 + 0.27 * Math.sqrt(t / r)
        vm +=
          surfaceStress *
          (kt - 1) *
          Math.exp(-(dc * dc) / (2 * (0.6 * r + 0.8) ** 2)) *
          edgeFalloff(p, g)
      } else {
        const rho = Math.max(cornerDistance(p), h * 0.5)
        vm +=
          surfaceStress *
          0.95 *
          Math.sqrt(t / 2 / (rho + 0.15)) *
          Math.exp(-((rho / (0.45 * t)) ** 2))
      }

      // Holes: concentration around the edge, strongest across the stress direction.
      for (const hole of holes) {
        const du = (p[(hole.axis + 1) % 3] ?? 0) - (hole.c[(hole.axis + 1) % 3] ?? 0)
        const dv = (p[(hole.axis + 2) % 3] ?? 0) - (hole.c[(hole.axis + 2) % 3] ?? 0)
        const rr = Math.hypot(du, dv)
        if (rr > hole.R * 4) continue
        const local =
          (Math.abs(moment(toBeam(hole.c[0] || t / 2, hole.c[2] || t / 2).s)) * (t / 2)) / I + 6
        const ang = hole.axis === 0 ? du / (rr || 1) : dv / (rr || 1)
        const bump = Math.exp(-((rr - hole.R) ** 2) / (2 * (0.45 * hole.R) ** 2))
        vm += local * (hole.kt - 1) * bump * (0.35 + 0.65 * ang * ang)
      }
      return vm
    },
    displacement(p) {
      const { s, d } = toBeam(p[0], p[2])
      const th = sample(theta, s)
      const [tx, tz] = tangent(s)
      const x = sample(ux, s) - th * d * tx
      const z = sample(uz, s) - th * d * tz
      // A little Poisson-like lateral breathing so the y component is not dead zero.
      const y = (p[1] - W / 2) * th * 0.004
      return [x, y, z]
    },
  }
}

/** Fillet concentration fades slightly toward the free side edges (plane stress there). */
function edgeFalloff(p: Vec3, g: BracketParams) {
  const e = Math.min(p[1], g.W - p[1])
  return 0.88 + 0.12 * Math.min(1, e / 6)
}
