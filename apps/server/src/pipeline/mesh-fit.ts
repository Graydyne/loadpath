import type { Problem } from "@loadpath/contracts"
import { estimateMesh, meshTooLarge, sizeThatFits } from "@loadpath/mesher-gmsh"
import type { LoadedGeometry, Study } from "@loadpath/study"
import { meshPlan } from "./request.ts"

/*
 * study.check's MeshTooLarge: the study's mesh (its size and every refinement, as the run would
 * mesh it) estimated against the memory a tool may use on this machine, the same test mesh()
 * refuses with before Gmsh starts.
 */

export const meshFitProblems = (
  study: Study,
  geometry: LoadedGeometry,
  budgetBytes: number,
): readonly Problem[] => {
  const plan = meshPlan({ study, geometry })
  const error = meshTooLarge(geometry.index, plan, budgetBytes)
  if (error === null) return []
  const size = sizeThatFits(estimateMesh(geometry.index, plan), plan, budgetBytes)
  // A set size has one command that fixes it; a preset that does not fit is the refinements'.
  const explicit = study.mesh.size.preset === null && size > plan.globalSize
  return [
    {
      code: "MeshTooLarge",
      severity: "error",
      message: error.message,
      fix: error.fix,
      ...(explicit ? { command: { cmd: "mesh.set", size: `${size} mm` } } : {}),
    },
  ]
}
