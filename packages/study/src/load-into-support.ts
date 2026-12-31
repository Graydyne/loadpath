import {
  type FaceId,
  type FaceInfo,
  type Problem,
  type Vec3,
  dot,
  largerFaceSameWay,
  sub,
} from "@loadpath/contracts"
import { Result } from "effect"
import { itemLabel } from "./describe"
import { loadDirection } from "./direction"
import type { LoadedGeometry } from "./features"
import { LOAD_STUDY } from "./kinds/loads"
import { SUPPORT_STUDY } from "./kinds/supports"
import { type Study, itemsOf, targetFaces } from "./model"
import { facesPlace } from "./places"

/*
 * A load that goes straight into its support, so little of the part carries it. On the wall hook,
 * face.top is the back plate's top, not the arm a hook is loaded on. Two ways to see it:
 *
 * - The load's line of action runs into a held hole across the hole's axis: down the plate into
 *   the screws. A load beside its holes (the L-bracket's top face), along their axis (a hole
 *   loaded along its bolt) or behind its support does not.
 * - The load presses on the edge of a plate whose flat side is fixed: down the back plate, along
 *   the wall. A push sideways bends the plate, and a block is not a plate, so neither counts; and
 *   loading an edge is often right, so it counts only when a larger face points the same way
 *   (`largerFaceSameWay`).
 */

/** Within this of square to the load (10°): a hole it runs across, or a flat face it runs along. */
const ACROSS_SIN = Math.sin((10 * Math.PI) / 180)

/** The load presses into its faces rather than along them (45°). */
const PRESSES_COS = Math.SQRT1_2
/** The held face runs on ahead of the load at least this many times the loaded edge's depth. */
const PLATE = 3

const AXES = [0, 1, 2] as const

/** The area-weighted centre of some faces, or null when none has an area. */
const centreOf = (faces: readonly FaceId[], geometry: LoadedGeometry): Vec3 | null => {
  let area = 0
  const sum: [number, number, number] = [0, 0, 0]
  for (const id of faces) {
    const f = geometry.faces.get(id)
    if (f === undefined) continue
    area += f.area
    for (const k of AXES) sum[k] += f.centroid[k] * f.area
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

/** How far the line from `from` along unit `d` runs over a flat face's box, ahead of the load. */
const runOver = (from: Vec3, d: Vec3, box: FaceInfo["bbox"], slack: number): number => {
  let start = 0
  let end = Infinity
  for (const k of AXES) {
    const lo = box.min[k] - slack - from[k]
    const hi = box.max[k] + slack - from[k]
    if (Math.abs(d[k]) < 1e-9) {
      if (lo > 0 || hi < 0) return 0
      continue
    }
    start = Math.max(start, Math.min(lo / d[k], hi / d[k]))
    end = Math.min(end, Math.max(lo / d[k], hi / d[k]))
  }
  return Math.max(0, end - start)
}

/**
 * Whether a load on `faces` from `from` along unit `d` presses on the edge of a plate that the
 * flat face `id` is the side of.
 */
const pressesEdge = (
  faces: readonly FaceId[],
  from: Vec3,
  d: Vec3,
  id: FaceId,
  geometry: LoadedGeometry,
): boolean => {
  const held = geometry.faces.get(id)
  if (held === undefined || held.kind !== "plane") return false
  const n = held.normal
  if (Math.abs(dot(n, d)) > ACROSS_SIN) return false
  const presses = (f: FaceId) => {
    const face = geometry.faces.get(f)
    return face?.kind === "plane" && dot(face.normal, d) <= -PRESSES_COS
  }
  if (!faces.every(presses)) return false
  // How far behind the held face a point is, in the material.
  const behind = (p: Vec3) => dot(n, sub(held.centroid, p))
  const depth = behind(from)
  if (depth < 0) return false
  const furthest = Math.max(
    ...faces.flatMap((f) => {
      const box = geometry.faces.get(f)?.bbox
      if (box === undefined) return []
      // The box's corner furthest behind the face.
      const corner = (k: 0 | 1 | 2) => (n[k] > 0 ? box.min[k] : box.max[k])
      return [behind([corner(0), corner(1), corner(2)])]
    }),
  )
  const onFace: Vec3 = [from[0] + depth * n[0], from[1] + depth * n[1], from[2] + depth * n[2]]
  return furthest * PLATE < runOver(onFace, d, held.bbox, 1e-4 * geometry.diagonal)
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
    const larger = largerFaceSameWay(geometry.index, faces)
    const problem = (support: (typeof held)[number], into: readonly FaceId[], runs: string) => ({
      code: "LoadIntoSupport" as const,
      severity: "warning" as const,
      message: `${itemLabel(load)} on ${facesPlace(geometry.places, faces)} ${runs} ${facesPlace(geometry.places, into)}, which ${itemLabel(support)} holds: the load runs through the part between them into the support, so little of the part carries it.${larger === null ? "" : ` A larger face points the same way: ${facesPlace(geometry.places, [larger.id])}.`}`,
      fix: "If the load hangs or presses somewhere else in use (a hook's arm, a shelf, a handle), move it there with item.update; otherwise this is as meant.",
      items: [load.id, support.id],
      faces: [...faces, ...into],
    })
    const intoHoles = held.flatMap((support): Problem[] => {
      const holes = targetFaces(support.target).filter((id) => runsInto(from, d, id, geometry))
      return holes.length === 0 ? [] : [problem(support, holes, "points straight at")]
    })
    // Held by its holes and its wall face, the hook says it once.
    if (intoHoles.length > 0 || larger === null) return intoHoles
    return held
      .filter((support) => SUPPORT_STUDY[support.command.kind].holdsAlongFace)
      .flatMap((support): Problem[] => {
        const walls = targetFaces(support.target).filter((id) =>
          pressesEdge(faces, from, d, id, geometry),
        )
        return walls.length === 0 ? [] : [problem(support, walls, "runs straight along")]
      })
  })
}

/** The same, for a result: a load on the wrong face can pass because little of the part carries it. */
export const loadIntoSupportNotes = (study: Study, geometry: LoadedGeometry): readonly string[] =>
  loadIntoSupportChecks(study, geometry).map((p) => p.message)
