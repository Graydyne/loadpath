import type { ToolServices } from "@loadpath/tools"
import { Effect } from "effect"
import { num, reactionSetName } from "./deck.ts"
import type { CompiledLoads } from "./loads.ts"
import { norm } from "./math.ts"
import { solveLinearStatic } from "./solve.ts"
import {
  type LinearSolver,
  type SolveRequest,
  type SolveResult,
  type SolverError,
  type SolverMesh,
  solverError,
} from "./types.ts"

/*
 * The adapter's analysis steps: one closed list, and one table entry per step kind with the
 * `*STEP` block it writes and how it solves. The model part of the deck (nodes, elements,
 * material, sets, constraints) is shared in deck.ts. The adapter does not know the study's
 * analysis types; the server maps them onto these kinds in one table.
 */

export const STEP_KINDS = ["static", "frequency", "buckle", "heat"] as const
export type StepKind = (typeof STEP_KINDS)[number]

/** Eigenmodes of the held (or free) part: `*FREQUENCY`. */
export interface FrequencyRequest extends Omit<SolveRequest, "loads"> {
  /** How many modes, 1..50. */
  readonly modes: number
  /** Search only this band, Hz; null from 0 Hz up. */
  readonly range: { readonly from: number; readonly to: number } | null
}

/** Linear buckling of the static loads as the reference: `*BUCKLE`. */
export interface BuckleRequest extends SolveRequest {
  readonly modes: number
}

/** Steady-state heat transfer on the same mesh: `*HEAT TRANSFER, STEADY STATE`. */
export interface HeatRequest {
  readonly mesh: SolverMesh
  /** W/(m·K) in the internal system (numerically mW/(mm·K)). */
  readonly conductivity: number
  readonly workDir: string
  readonly timeoutMs?: number
}

/** A mode shape: 3 per node, normalised so the largest displacement is 1. */
export interface ModeShape {
  readonly n: number
  readonly shape: Float64Array
}

export interface FrequencyResult {
  readonly modes: readonly (ModeShape & { readonly frequency: number })[]
  readonly logTail: string
  readonly wallTimeMs: number
}

export interface BuckleResult {
  readonly factors: readonly (ModeShape & { readonly factor: number })[]
  readonly logTail: string
  readonly wallTimeMs: number
}

export interface HeatResult {
  /** 1 per node, °C */
  readonly temperature: Float64Array
  /** 3 per node, mW/mm² */
  readonly flux: Float64Array
  readonly logTail: string
  readonly wallTimeMs: number
}

export interface StepRequests {
  readonly static: SolveRequest
  readonly frequency: FrequencyRequest
  readonly buckle: BuckleRequest
  readonly heat: HeatRequest
}

export interface StepResults {
  readonly static: SolveResult
  readonly frequency: FrequencyResult
  readonly buckle: BuckleResult
  readonly heat: HeatResult
}

export type SolveRequestOf<K extends StepKind> = StepRequests[K]
export type SolveResultOf<K extends StepKind> = StepResults[K]

/** What a static step block needs from the compiled model. */
export interface StaticBlockInput {
  readonly loads: CompiledLoads
  /** Per support: the nodes whose reaction it reports. */
  readonly reactionSets: readonly (readonly number[])[]
  readonly solver: LinearSolver
}

export interface Step<K extends StepKind> {
  /** The procedure card, as CalculiX names it. */
  readonly procedure: string
  /** Writes the request's deck, runs ccx and reads its result files into this kind's result. */
  readonly solve: (
    req: SolveRequestOf<K>,
  ) => Effect.Effect<SolveResultOf<K>, SolverError, ToolServices>
}

const SOLVER_KEYWORD: { readonly [K in LinearSolver]: string } = {
  pastix: "PASTIX",
  spooles: "SPOOLES",
  "iterative-scaling": "ITERATIVE SCALING",
}

/**
 * Appends the `*STEP` block of a linear static step to the deck: loads, then the outputs the
 * readers expect. It writes into `out` rather than returning lines, because a fine mesh's block
 * has hundreds of thousands of them and spreading those into `push` overflows the stack.
 */
export const writeStaticBlock = (
  out: string[],
  { loads, reactionSets, solver }: StaticBlockInput,
): void => {
  out.push("*STEP", `*STATIC, SOLVER=${SOLVER_KEYWORD[solver]}`)
  if (loads.nodalForces.size > 0) {
    out.push("*CLOAD")
    for (const [node, f] of [...loads.nodalForces.entries()].toSorted((a, b) => a[0] - b[0])) {
      f.forEach((value, k) => {
        if (value !== 0) out.push(`${node + 1}, ${k + 1}, ${num(value)}`)
      })
    }
  }
  if (loads.gravity !== undefined && norm(loads.gravity) > 0) {
    const g = norm(loads.gravity)
    const [dx, dy, dz] = loads.gravity.map((c) => c / g) as [number, number, number]
    out.push("*DLOAD", `EALL, GRAV, ${num(g)}, ${num(dx)}, ${num(dy)}, ${num(dz)}`)
  }
  // NOE: since 2.14 asking for S also writes ccx's ERR field, a heuristic (30 × the spread of the
  // worst principal stress inside each element, in %), not an energy-norm estimate. Loadpath
  // computes its own error from the integration-point stresses (server recovery.ts).
  out.push("*NODE FILE", "U", "*EL FILE", "S, NOE")
  reactionSets.forEach((nodes, i) => {
    if (nodes.length > 0) out.push(`*NODE PRINT, NSET=${reactionSetName(i)}, TOTALS=YES`, "RF")
  })
  out.push("*EL PRINT, ELSET=EALL", "S")
  out.push("*END STEP")
}

/** A step this build has no writer or reader for yet: its wave fills the entry in. */
const notYet =
  <K extends StepKind>(kind: K, procedure: string) =>
  (_req: SolveRequestOf<K>): Effect.Effect<SolveResultOf<K>, SolverError, ToolServices> =>
    Effect.fail(
      solverError(
        "BadRequest",
        `This build of the CalculiX adapter cannot write a ${procedure} step (${kind}) yet.`,
        "Run a static study instead.",
      ),
    )

export const STEPS: { readonly [K in StepKind]: Step<K> } = {
  // Its block is `writeStaticBlock`, which deck.ts writes after the shared model.
  static: { procedure: "*STATIC", solve: (req) => solveLinearStatic(req) },
  frequency: { procedure: "*FREQUENCY", solve: notYet("frequency", "*FREQUENCY") },
  buckle: { procedure: "*BUCKLE", solve: notYet("buckle", "*BUCKLE") },
  heat: { procedure: "*HEAT TRANSFER", solve: notYet("heat", "*HEAT TRANSFER") },
}

/** Solve one step of kind `kind`: the adapter's entry point for every analysis. */
export const solve = <K extends StepKind>(
  kind: K,
  req: SolveRequestOf<K>,
): Effect.Effect<SolveResultOf<K>, SolverError, ToolServices> => (STEPS[kind] as Step<K>).solve(req)
