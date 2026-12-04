import type { Box, FaceId, FaceInfo } from "./types.ts"

/*
 * Walls, found from the face index alone: two planar faces whose outward normals point away from
 * each other (so the material lies between them), with a gap between their planes, and whose
 * outlines overlap when seen along the normal. Outlines are the faces' bounding boxes, so an
 * L-shaped face may claim a wall where it has none; that costs elements, never accuracy. Two faces
 * whose normals point at each other bound a gap (a slot), not a wall.
 */

/** Normals within about 2.6 degrees of opposite. */
const OPPOSITE = -0.999
/** Gaps below this share of the faces' size are the same plane, not a wall. */
const SAME_PLANE = 1e-6

/** A planar face that bounds a wall, at the wall's thinnest. */
export interface WallFace {
  readonly id: FaceId
  readonly area: number
  /** mm, between this face's plane and the opposing face's. */
  readonly thickness: number
  /** mm²: how much of this face lies over the opposing face (at most `area`). */
  readonly overlap: number
}

type Vec = readonly [number, number, number]
type Plane = Extract<FaceInfo, { kind: "plane" }>

const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Two unit vectors spanning the plane with normal `n`. */
const inPlane = (n: Vec): readonly [Vec, Vec] => {
  const helper: Vec = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const u0: Vec = [
    n[1] * helper[2] - n[2] * helper[1],
    n[2] * helper[0] - n[0] * helper[2],
    n[0] * helper[1] - n[1] * helper[0],
  ]
  const length = Math.hypot(...u0)
  const u: Vec = [u0[0] / length, u0[1] / length, u0[2] / length]
  const v: Vec = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
  return [u, v]
}

/** The interval a box covers along unit direction `d`: its centre's ± its half-size's reach. */
const extent = (box: Box, d: Vec): readonly [number, number] => {
  let centre = 0
  let reach = 0
  for (const i of [0, 1, 2] as const) {
    centre += ((box.min[i] + box.max[i]) / 2) * d[i]
    reach += ((box.max[i] - box.min[i]) / 2) * Math.abs(d[i])
  }
  return [centre - reach, centre + reach]
}

const shared = (a: readonly [number, number], b: readonly [number, number]): number =>
  Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]))

/** A planar face, with its outline's extent along two directions in its plane. */
interface Seen {
  readonly face: Plane
  readonly u: Vec
  readonly v: Vec
  readonly alongU: readonly [number, number]
  readonly alongV: readonly [number, number]
}

const seen = (face: Plane): Seen => {
  const [u, v] = inPlane(face.normal)
  return { face, u, v, alongU: extent(face.bbox, u), alongV: extent(face.bbox, v) }
}

/** The wall between `a` and `b`, seen from `a`, or null when they bound none. */
const wallBetween = (a: Seen, b: Plane): WallFace | null => {
  const { face } = a
  const offset: Vec = [
    b.centroid[0] - face.centroid[0],
    b.centroid[1] - face.centroid[1],
    b.centroid[2] - face.centroid[2],
  ]
  // The material is behind `face`, so a wall's other side is behind it too.
  const thickness = -dot(offset, face.normal)
  if (thickness <= SAME_PLANE * Math.sqrt(face.area)) return null
  const overlap = shared(a.alongU, extent(b.bbox, a.u)) * shared(a.alongV, extent(b.bbox, a.v))
  return overlap > 0
    ? { id: face.id, area: face.area, thickness, overlap: Math.min(overlap, face.area) }
    : null
}

/** Every planar face that bounds a wall, each at its thinnest wall. */
export const wallFaces = (faces: readonly FaceInfo[]): WallFace[] => {
  const planes = faces.filter((f): f is Plane => f.kind === "plane").map(seen)
  const walls: WallFace[] = []
  for (const a of planes) {
    let thinnest: WallFace | null = null
    for (const b of planes) {
      if (dot(a.face.normal, b.face.normal) > OPPOSITE) continue
      const wall = wallBetween(a, b.face)
      if (wall !== null && (thinnest === null || wall.thickness < thinnest.thickness))
        thinnest = wall
    }
    if (thinnest !== null) walls.push(thinnest)
  }
  return walls
}
