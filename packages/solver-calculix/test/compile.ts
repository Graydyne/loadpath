import { Result } from "effect"
import { type CompiledConstraints, compileConstraints } from "../src/constraints.ts"
import { type CompiledLoads, compileLoads } from "../src/loads.ts"
import { loadParts } from "../src/parts/loads.ts"
import { supportParts } from "../src/parts/supports.ts"
import type { Load, SolverError, SolverMesh, Support } from "../src/index.ts"

/** A request's loads as the solve compiles them: through each kind's part, then merged. */
export const compiledLoads = (
  mesh: SolverMesh,
  loads: readonly Load[],
  density: number,
): Result.Result<CompiledLoads, SolverError> =>
  Result.map(loadParts(mesh, loads), (parts) => compileLoads(mesh, parts, () => density))

/** As compiledLoads, for loads every face can carry. */
export const compiledOrThrow = (
  mesh: SolverMesh,
  loads: readonly Load[],
  density: number,
): CompiledLoads => {
  const result = compiledLoads(mesh, loads, density)
  if (Result.isFailure(result))
    throw new Error(`unexpected load problem: ${result.failure.message}`)
  return result.success
}

/** A request's supports as the solve compiles them. */
export const compiledConstraints = (
  mesh: SolverMesh,
  supports: readonly Support[],
): CompiledConstraints => compileConstraints(supportParts(mesh, supports))
