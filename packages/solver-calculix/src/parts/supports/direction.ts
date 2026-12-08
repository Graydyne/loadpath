import { norm } from "../../math.ts"
import type { SolverError, Vec3 } from "../../types.ts"
import { badRequest, finiteVec } from "../types.ts"

/** A support's normal or axis must be a direction: finite and not zero. */
export const checkDirection = (vector: Vec3, index: number): SolverError | undefined =>
  !finiteVec(vector) || norm(vector) === 0
    ? badRequest(
        `Support ${index} has a zero or non-finite direction.`,
        "Pass the face normal or hole axis as a non-zero vector.",
      )
    : undefined
