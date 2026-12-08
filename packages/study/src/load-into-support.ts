import type { FaceId, Problem, Vec3 } from "@loadpath/contracts"
import { Result } from "effect"
import { itemLabel } from "./describe"
import { loadDirection } from "./direction"
import type { LoadedGeometry } from "./features"
import { LOAD_STUDY } from "./kinds/loads"
import { SUPPORT_STUDY } from "./kinds/supports"
import { type Study, itemsOf, targetFaces } from "./model"
import { facesPlace } from "./places"

/*
 * A load whose line of action runs straight into a held hole, across the hole's axis: the force
 * goes down the wall between them into the fixture and little of the part carries it. On the
 * wall hook, face.top is the back plate's top, right above both screws, not the arm a hook is
 * loaded on. A load beside its holes (the L-bracket's top face), along their axis (a hole
 * loaded along its bolt), behind its support (a bar pulled from a fixed end) or on flat supported
 * faces (a beam's root) does not run into a hole across its axis, so is not reported.
 */

/** A hole's axis within this of square to the load: the load runs across it (10°). */
const ACROSS_SIN = Math.sin((10 * Math.PI) / 180)

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/** The area-weighted centre of some faces, or null when none has an area. */
const centreOf = (faces: readonly FaceId[], geometry: LoadedGeometry): Vec3 | null => {
  let area = 0
  const sum: [number, number, number] = [0, 0, 0]
  for (const id of faces) {
    const f = geometry.faces.get(id)
    if (f === undefined) continue
    area += f.area
    for (const k of [0, 1, 2] as const) sum[k] += f.centroid[k] * f.area
  }
  return area > 0 ? [sum[0] / area, sum[1] / area, sum[2] / area] : null
}

/**
 * Whether the ray from `from` along unit `d` passes through the hole: across its axis, ahead
 * of the load, within its radius of the axis and along the hole's own length.
 */
const runsInto = (from: Vec3, d: Vec3, id: FaceId, geometry: LoadedGeometry): boolean => {
  const f = geometry.faces.get(id)
  if (f === undefined || f.kind !== "cylinder" || !f.concave) return false
  const a = f.axis.direction
  const across = dot(a, d)
  if (Math.abs(across) > ACROSS_SIN) return false
  // Closest points of the ray c + t·d and the axis o + s·a (both unit; not parallel here).
  const w = sub(from, f.axis.origin)
  const denominator = 1 - across * across
  const t = (across * dot(w, a) - dot(w, d)) / denominator
  const s = (dot(w, a) - across * dot(w, d)) / denominator
  if (!(t > 0)) return false
  const onRay: Vec3 = [from[0] + t * d[0], from[1] + t * d[1], from[2] + t * d[2]]
  const onAxis: Vec3 = [
    f.axis.origin[0] + s * a[0],
    f.axis.origin[1] + s * a[1],
    f.axis.origin[2] + s * a[2],
  ]
  const gap = sub(onRay, onAxis)
  if (Math.sqrt(dot(gap, gap)) > f.radius) return false
  // Along the hole: within half its length (its area over its circumference) of its centre.
  const length = f.area / (2 * Math.PI * f.radius)
  return Math.abs(dot(sub(onAxis, f.centroid), a)) <= length / 2 + f.radius
}

export const loadIntoSupportChecks = (study: Study, geometry: LoadedGeometry): Problem[] => {
  const held = itemsOf(study, "support").filter(
    (s) => !s.suppressed && s.target !== null && SUPPORT_STUDY[s.command.kind].takesLoad,
  )
  return itemsOf(study, "load").flatMap((load): Problem[] => {
    // A force on its faces along one direction; a bearing load presses into its own hole.
    const kind = LOAD_STUDY[load.command.kind]
    const along = kind.acts === "faces" && kind.way === "direction" && kind.shape === undefined
    if (load.suppressed || load.target === null || !along) return []
    const resolved = loadDirection(load, geometry)
    if (resolved === null || Result.isFailure(resolved)) return []
    const d = resolved.success.direction.vector
    const faces = targetFaces(load.target)
    const from = centreOf(faces, geometry)
    if (from === null) return []
    return held.flatMap((support): Problem[] => {
      const holes = targetFaces(support.target).filter((id) => runsInto(from, d, id, geometry))
      if (holes.length === 0) return []
      const loaded = facesPlace(geometry.places, faces)
      const holds = facesPlace(geometry.places, holes)
      return [
        {
          code: "LoadIntoSupport",
          severity: "warning",
          message: `${itemLabel(load)} on ${loaded} points straight at ${holds}, which ${itemLabel(support)} holds: the load runs through the part between them into the support, so little of the part carries it.`,
          fix: "If the load hangs or presses somewhere else in use (a hook's arm, a shelf, a handle), move it there with item.update; otherwise this is as meant.",
          items: [load.id, support.id],
          faces: [...faces, ...holes],
        },
      ]
    })
  })
}
