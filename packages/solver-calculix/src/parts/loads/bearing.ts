import {
  BEARING_AXIAL_TOLERANCE,
  type RadialPoint,
  bearingPressure,
  formatNumber,
} from "@loadpath/contracts"
import { Result } from "effect"
import { type NodalForces, forEachFacePoint, integrateTraction, radialFrom } from "../../faces.ts"
import { add, cross, dot, norm, scale, sub, unit } from "../../math.ts"
import type { Axis, ElementFace, SolverMesh, Vec3 } from "../../types.ts"
import {
  type LoadPart,
  badRequest,
  checkFaces,
  checkFinite,
  finiteVec,
  loadPartId,
} from "../types.ts"

/**
 * Bearing: contact pressure p = max(0, r·a) = |a| cos θ on the part of the hole facing the load,
 * pushing the material outward along the radius. On a whole hole that is the usual cosine over
 * half the bore; `a` is solved for so the resultant is exactly `total` on any part of a hole too.
 * `total` must be perpendicular to the axis (checked at the boundary). Undefined when the faces
 * do not face the load closely enough (see bearingPressure).
 */
export const bearingLoads = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  total: Vec3,
  axis: Axis,
): NodalForces | undefined => {
  const n = unit(axis.direction)
  const across = sub(total, scale(n, dot(total, n)))
  const e1 = unit(across)
  const e2 = cross(n, e1)
  const points: RadialPoint[] = []
  forEachFacePoint(mesh, faces, (_, p) => {
    const r = unit(radialFrom(axis, p.x))
    points.push({ u: dot(r, e1), v: dot(r, e2), w: p.dA })
  })
  const a = bearingPressure(points, [norm(across), 0])
  if (a === undefined) return undefined
  const along = add(scale(e1, a[0]), scale(e2, a[1]))
  return integrateTraction(mesh, faces, (p) => {
    const r = unit(radialFrom(axis, p.x))
    return scale(r, Math.max(0, dot(r, along)))
  })
}

/** Pin bearing on a hole: a cosine contact pressure whose resultant is exactly `total`. */
export const BEARING_PART: LoadPart<"bearing"> = {
  check: (load, index, context) => {
    const invalid =
      checkFaces(load.faces, index, context) ?? checkFinite(finiteVec(load.total), index)
    if (invalid !== undefined) return invalid
    if (
      !finiteVec(load.axis.direction) ||
      norm(load.axis.direction) === 0 ||
      norm(load.total) === 0
    )
      return badRequest(
        `Bearing load ${index} needs a non-zero force and hole axis.`,
        "Pass the hole axis and a force across it.",
      )
    const axial = dot(load.total, unit(load.axis.direction))
    return Math.abs(axial) > BEARING_AXIAL_TOLERANCE * norm(load.total)
      ? badRequest(
          `Bearing load ${index} has a component of ${formatNumber(axial)} N along the hole axis; a bearing load acts across the hole only.`,
          "Give the bearing load a direction perpendicular to the hole axis, and apply the axial part as a separate force on a face.",
        )
      : undefined
  },
  part: (load, index, mesh) => {
    const forces = bearingLoads(mesh, load.faces, load.total, load.axis)
    return forces === undefined
      ? Result.fail(
          badRequest(
            `Bearing load ${index} pushes towards a side of the hole that its faces do not cover, so contact pressure on them cannot carry it.`,
            "Select the whole hole (every face of the bore), or reverse the force if it points the wrong way.",
          ),
        )
      : Result.succeed({ id: loadPartId(index), nodalForces: forces })
  },
}
