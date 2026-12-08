import { type FaceId, FaceIdSchema, type Vec3 } from "@loadpath/contracts"

/**
 * The triangles each face is drawn with: per face, 9 numbers per triangle (its three corners).
 * The index describes planes and cylinders exactly but a B-spline face only by its bounding box,
 * so a `near` query measures freeform faces against these. They lie within the display's chordal
 * deflection of the true surface.
 */
export type DrawnFaces = ReadonlyMap<FaceId, Float32Array>

/** No triangles: freeform faces are measured by their bounding boxes. */
export const NO_DRAWN_FACES: DrawnFaces = new Map()

/** A face as the mesher draws it: vertex positions and triangle indices into them. */
export interface DrawnFace {
  readonly faceId: string
  readonly positions: ArrayLike<number>
  readonly indices: ArrayLike<number>
}

/** Drawn faces from the mesher's per-face tessellation. */
export const drawnFaces = (faces: readonly DrawnFace[]): DrawnFaces =>
  new Map(
    faces.map((face) => {
      const corners = new Float32Array(face.indices.length * 3)
      for (let i = 0; i < face.indices.length; i++) {
        const v = face.indices[i] ?? 0
        for (let k = 0; k < 3; k++) corners[i * 3 + k] = face.positions[v * 3 + k] ?? 0
      }
      return [FaceIdSchema.make(face.faceId), corners] as const
    }),
  )

/**
 * Distance from `p` to the closest point of triangle (a, b, c): Ericson, Real-Time Collision
 * Detection (2005), §5.1.5, by the Voronoi region of the triangle `p` falls in.
 */
const triangleDistance = (p: Vec3, t: Float32Array, o: number): number => {
  const ax = t[o] ?? 0,
    ay = t[o + 1] ?? 0,
    az = t[o + 2] ?? 0
  const abx = (t[o + 3] ?? 0) - ax,
    aby = (t[o + 4] ?? 0) - ay,
    abz = (t[o + 5] ?? 0) - az
  const acx = (t[o + 6] ?? 0) - ax,
    acy = (t[o + 7] ?? 0) - ay,
    acz = (t[o + 8] ?? 0) - az
  const apx = p[0] - ax,
    apy = p[1] - ay,
    apz = p[2] - az
  const at = (u: number, v: number) =>
    Math.hypot(
      ax + u * abx + v * acx - p[0],
      ay + u * aby + v * acy - p[1],
      az + u * abz + v * acz - p[2],
    )
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  if (d1 <= 0 && d2 <= 0) return at(0, 0)
  const bpx = apx - abx,
    bpy = apy - aby,
    bpz = apz - abz
  const d3 = abx * bpx + aby * bpy + abz * bpz
  const d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) return at(1, 0)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0)
  const cpx = apx - acx,
    cpy = apy - acy,
    cpz = apz - acz
  const d5 = abx * cpx + aby * cpy + abz * cpz
  const d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) return at(0, 1)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6))
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    return at(1 - w, w)
  }
  const denom = 1 / (va + vb + vc)
  return at(vb * denom, vc * denom)
}

/** Distance from `p` to the closest of a face's drawn triangles. */
export const drawnDistance = (corners: Float32Array, p: Vec3): number => {
  let best = Infinity
  for (let o = 0; o + 9 <= corners.length; o += 9)
    best = Math.min(best, triangleDistance(p, corners, o))
  return best
}
