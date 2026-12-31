import { type FaceId, type FaceInfo, type PlaneFace, dot } from "./geometry"

/*
 * Whether a flat face has a larger one facing the same way. A name such as face.top is the
 * outermost face, not the main one: on a wall hook it is the top of the back plate, and the arm's
 * top, five times larger, points up too. The load check, the "No load yet" example and the
 * geometry text all ask here.
 */

/** Two flat faces point the same way within this (1°, as the named faces are grouped). */
const SAME_WAY_COS = Math.cos((1 * Math.PI) / 180)
/** A face within this of the chosen area is its equal (two lugs of a clevis), not a larger one. */
const LARGER = 1.01

interface PartFaces {
  readonly faces: readonly FaceInfo[]
  readonly bodies: readonly { readonly faces: readonly string[] }[]
}

/**
 * The largest flat face that points the way the `chosen` flat faces do, on the same body, when it
 * is larger than all of them together; else null, as for faces that are not flat or differ.
 */
export const largerFaceSameWay = (part: PartFaces, chosen: readonly FaceId[]): PlaneFace | null => {
  const ids = new Set<string>(chosen)
  const picked = part.faces.filter((f) => ids.has(f.id))
  const flat = picked.filter((f): f is PlaneFace => f.kind === "plane")
  const [first] = flat
  if (first === undefined || flat.length < picked.length) return null
  const sameWay = (f: PlaneFace) => dot(f.normal, first.normal) >= SAME_WAY_COS
  if (!flat.every(sameWay)) return null
  const body = new Set(part.bodies.find((b) => b.faces.includes(first.id))?.faces)
  const area = flat.reduce((sum, f) => sum + f.area, 0)
  return part.faces
    .filter((f): f is PlaneFace => f.kind === "plane")
    .filter((f) => !ids.has(f.id) && body.has(f.id) && sameWay(f) && f.area > area * LARGER)
    .reduce<PlaneFace | null>((best, f) => (best === null || f.area > best.area ? f : best), null)
}
