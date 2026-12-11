import type { ToolServices } from "@loadpath/tools"
import { Effect } from "effect"
import {
  type BuckleRequest,
  type BuckleResult,
  type FrequencyRequest,
  type FrequencyResult,
  solveBuckle,
  solveFrequency,
} from "./eigen.ts"
import { type HeatRequest, type HeatResult, solveHeat } from "./heat.ts"
import { solveLinearStatic } from "./solve.ts"
import { type SolveRequest, type SolveResult, type SolverError } from "./types.ts"

export type {
  BuckleRequest,
  BuckleResult,
  FrequencyMode,
  FrequencyRequest,
  FrequencyResult,
  ModeShape,
} from "./eigen.ts"

/*
 * The adapter's analysis steps: one closed list, and one table entry per step kind with the
 * `*STEP` block it writes and how it solves. The model part of the deck (nodes, elements,
 * material, sets, constraints) is shared in deck.ts. The adapter does not know the study's
 * analysis types; the server maps them onto these kinds in one table.
 */

export const STEP_KINDS = ["static", "frequency", "buckle", "heat"] as const
export type StepKind = (typeof STEP_KINDS)[number]

export type { HeatRequest, HeatResult } from "./heat.ts"

interface StepRequests {
  readonly static: SolveRequest
  readonly frequency: FrequencyRequest
  readonly buckle: BuckleRequest
  readonly heat: HeatRequest
}

interface StepResults {
  readonly static: SolveResult
  readonly frequency: FrequencyResult
  readonly buckle: BuckleResult
  readonly heat: HeatResult
}

export type SolveRequestOf<K extends StepKind> = StepRequests[K]
export type SolveResultOf<K extends StepKind> = StepResults[K]

interface Step<K extends StepKind> {
  /** The procedure card, as CalculiX names it. */
  readonly procedure: string
  /** Writes the request's deck, runs ccx and reads its result files into this kind's result. */
  readonly solve: (
    req: SolveRequestOf<K>,
  ) => Effect.Effect<SolveResultOf<K>, SolverError, ToolServices>
}

export const STEPS: { readonly [K in StepKind]: Step<K> } = {
  // Its block is `writeStaticBlock` (static-step.ts), which deck.ts writes after the shared model.
  static: { procedure: "*STATIC", solve: (req) => solveLinearStatic(req) },
  frequency: { procedure: "*FREQUENCY", solve: (req) => solveFrequency(req) },
  buckle: { procedure: "*BUCKLE", solve: (req) => solveBuckle(req) },
  heat: { procedure: "*HEAT TRANSFER", solve: (req) => solveHeat(req) },
}

/** Solve one step of kind `kind`: the adapter's entry point for every analysis. */
export const solve = <K extends StepKind>(
  kind: K,
  req: SolveRequestOf<K>,
): Effect.Effect<SolveResultOf<K>, SolverError, ToolServices> => (STEPS[kind] as Step<K>).solve(req)
