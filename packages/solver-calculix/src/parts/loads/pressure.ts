import { Result } from "effect"
import { integrateTraction } from "../../faces.ts"
import { scale } from "../../math.ts"
import { type LoadPart, checkFaces, checkFinite, loadPartId } from "../types.ts"

/**
 * Pressure normal to the faces, positive into the material, as exact consistent nodal forces (a
 * `*DLOAD` pressure would be integrated by ccx with a lower-order rule, which on curved faces puts
 * other forces on the nodes than the exact ones the reactions are corrected with).
 */
export const PRESSURE_PART: LoadPart<"pressure"> = {
  check: (load, index, context) =>
    checkFaces(load.faces, index, context) ?? checkFinite(Number.isFinite(load.value), index),
  part: (load, index, mesh) =>
    Result.succeed({
      id: loadPartId(index),
      nodalForces: integrateTraction(mesh, load.faces, (p) => scale(p.inward, load.value)),
    }),
}
