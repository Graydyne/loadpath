import { Result } from "effect"
import { type NodalForces, faceArea, integrateTraction } from "../../faces.ts"
import { scale } from "../../math.ts"
import type { ElementFace, SolverMesh, Vec3 } from "../../types.ts"
import { type LoadPart, checkFaces, checkFinite, finiteVec, loadPartId } from "../types.ts"

/** Uniform traction total / area: corner nodes of a flat face get 0, midside nodes area/3 each. */
export const faceForceLoads = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  total: Vec3,
): NodalForces => {
  const traction = scale(total, 1 / faceArea(mesh, faces))
  return integrateTraction(mesh, faces, () => traction)
}

/** Total force spread as a uniform traction over the faces (consistent nodal loads). */
export const FACE_FORCE_PART: LoadPart<"faceForce"> = {
  check: (load, index, context) =>
    checkFaces(load.faces, index, context) ?? checkFinite(finiteVec(load.total), index),
  part: (load, index, mesh) =>
    Result.succeed({
      id: loadPartId(index),
      nodalForces: faceForceLoads(mesh, load.faces, load.total),
    }),
}
