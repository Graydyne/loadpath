import { num } from "./cards.ts"
import type { CompiledLoads } from "./loads.ts"
import type { DeckPart } from "./parts/types.ts"
import { SOLVER_KEYWORD, writeStepLoads } from "./static-step.ts"
import type { LinearSolver } from "./types.ts"

/*
 * The `*STEP` blocks of CalculiX's two eigenvalue procedures. Both write only the displacement
 * of each mode to the .frd file; the eigenvalue tables go to the .dat file without a request.
 */

/** The direct solvers an eigenvalue step can factor with: ccx refuses ITERATIVE SCALING there. */
export type EigenSolver = Exclude<LinearSolver, "iterative-scaling">

/**
 * `*FREQUENCY`: `count` modes, lowest first, optionally only within `range` (Hz; ccx reads the
 * bounds as cycles per time, and the time unit here is s). Manual §7.63: every single-point
 * constraint is zero at the start of the step, which is what a support means here.
 */
export const writeFrequencyBlock = (
  out: string[],
  input: {
    readonly count: number
    readonly range: { readonly from: number; readonly to: number } | null
    readonly solver: EigenSolver
  },
): void => {
  const { count, range, solver } = input
  out.push("*STEP", `*FREQUENCY, SOLVER=${SOLVER_KEYWORD[solver]}`)
  out.push(range === null ? String(count) : `${count}, ${num(range.from)}, ${num(range.to)}`)
  out.push("*NODE FILE", "U", "*END STEP")
}

/**
 * `*BUCKLE`: the `count` lowest buckling factors of the step's loads (manual §7.5). ccx solves the
 * static state of those loads itself, then the eigenproblem of the stiffness and the stress
 * stiffness; the .frd file holds that static state first, then one block per mode.
 */
export const writeBuckleBlock = (
  out: string[],
  input: {
    readonly count: number
    readonly loads: CompiledLoads
    readonly parts: readonly DeckPart[]
    readonly solver: EigenSolver
  },
): void => {
  out.push("*STEP", `*BUCKLE, SOLVER=${SOLVER_KEYWORD[input.solver]}`, String(input.count))
  writeStepLoads(out, input.loads, input.parts)
  out.push("*NODE FILE", "U", "*END STEP")
}
