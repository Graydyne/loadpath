import { Result } from "effect"
import { type NodalForces, forEachFacePoint, nodeAt } from "../../faces.ts"
import { add, cross, dot, norm, scale, solve3, sub } from "../../math.ts"
import type { ElementFace, SolverMesh, Vec3 } from "../../types.ts"
import {
  type LoadPart,
  badRequest,
  checkFaces,
  checkFinite,
  finiteVec,
  loadPartId,
} from "../types.ts"

/**
 * Remote force and moment at `point`, distributed like a distributing coupling with weights
 * w_i = ∫ N_i dA: f_i = w_i (F / W + α × r_i), with α chosen so Σ r_i × f_i is the moment about
 * the weighted centroid. Σ f_i = F exactly.
 */
export const remoteLoads = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  total: Vec3,
  point: Vec3,
  moment: Vec3,
): NodalForces | undefined => {
  const weights = new Map<number, number>()
  forEachFacePoint(mesh, faces, (nodes, p) =>
    nodes.forEach((node, k) => weights.set(node, (weights.get(node) ?? 0) + (p.n[k] ?? 0) * p.dA)),
  )
  let w = 0
  let centroid: Vec3 = [0, 0, 0]
  for (const [node, wi] of weights) {
    w += wi
    centroid = add(centroid, scale(nodeAt(mesh, node), wi))
  }
  centroid = scale(centroid, 1 / w)
  const m = add(moment, cross(sub(point, centroid), total))
  const j = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (const [node, wi] of weights) {
    const r = sub(nodeAt(mesh, node), centroid)
    const rr = dot(r, r)
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) {
        j[3 * a + b] = (j[3 * a + b] ?? 0) + wi * ((a === b ? rr : 0) - (r[a] ?? 0) * (r[b] ?? 0))
      }
    }
  }
  const alpha = norm(m) === 0 ? ([0, 0, 0] as Vec3) : solve3(j, m)
  if (alpha === undefined) return undefined
  const forces: NodalForces = new Map()
  for (const [node, wi] of weights) {
    const r = sub(nodeAt(mesh, node), centroid)
    forces.set(node, scale(add(scale(total, 1 / w), cross(alpha, r)), wi))
  }
  return forces
}

/** Force and moment at a point, carried to the faces like a distributing coupling. */
export const REMOTE_PART: LoadPart<"remote"> = {
  check: (load, index, context) =>
    checkFaces(load.faces, index, context) ?? checkFinite(finiteVec(load.total), index),
  part: (load, index, mesh) => {
    const forces = remoteLoads(mesh, load.faces, load.total, load.point, load.moment ?? [0, 0, 0])
    return forces === undefined
      ? Result.fail(
          badRequest(
            `Remote load ${index} sits on faces whose nodes lie on one line, so it cannot carry a moment.`,
            "Apply the remote load to a face with area, not an edge.",
          ),
        )
      : Result.succeed({ id: loadPartId(index), nodalForces: forces })
  },
}
