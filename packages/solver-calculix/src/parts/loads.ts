import { Result } from "effect"
import type { Load, SolverError, SolverMesh } from "../types.ts"
import { BEARING_PART } from "./loads/bearing.ts"
import { FACE_FORCE_PART } from "./loads/face-force.ts"
import { GRAVITY_PART } from "./loads/gravity.ts"
import { PRESSURE_PART } from "./loads/pressure.ts"
import { REMOTE_PART } from "./loads/remote.ts"
import type { CheckContext, DeckPart, LoadKind, LoadPart } from "./types.ts"

/** What each solver load kind writes, keyed by the request's Load union. */
const LOAD_PARTS: { readonly [K in LoadKind]: LoadPart<K> } = {
  faceForce: FACE_FORCE_PART,
  pressure: PRESSURE_PART,
  gravity: GRAVITY_PART,
  bearing: BEARING_PART,
  remote: REMOTE_PART,
}

/** A load's entry, taking that load (each entry takes its own kind's, and `load.kind` picks it). */
const partOf = <K extends LoadKind>(load: Load & { readonly kind: K }): LoadPart<K> =>
  LOAD_PARTS[load.kind]

export const checkLoad = (
  load: Load,
  index: number,
  context: CheckContext,
): SolverError | undefined => partOf(load).check(load, index, context)

/** Every load's part, in request order, or the first load its faces cannot carry. */
export const loadParts = (
  mesh: SolverMesh,
  loads: readonly Load[],
): Result.Result<DeckPart[], SolverError> => {
  const parts: DeckPart[] = []
  for (const [index, load] of loads.entries()) {
    const part = partOf(load).part(load, index, mesh)
    if (Result.isFailure(part)) return Result.fail(part.failure)
    parts.push(part.success)
  }
  return Result.succeed(parts)
}
