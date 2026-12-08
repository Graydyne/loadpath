import { num, reactionSetName } from "./cards.ts"
import type { CompiledLoads } from "./loads.ts"
import { norm } from "./math.ts"
import type { DeckPart } from "./parts/types.ts"
import type { LinearSolver } from "./types.ts"

/** What a static step block needs from the compiled model. */
export interface StaticBlockInput {
  readonly loads: CompiledLoads
  /** Per support: the nodes whose reaction it reports. */
  readonly reactionSets: readonly (readonly number[])[]
  readonly solver: LinearSolver
  /** Their step cards follow the loads; their output requests follow the readers'. */
  readonly parts: readonly DeckPart[]
}

export const SOLVER_KEYWORD: { readonly [K in LinearSolver]: string } = {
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
  { loads, reactionSets, solver, parts }: StaticBlockInput,
): void => {
  out.push("*STEP", `*STATIC, SOLVER=${SOLVER_KEYWORD[solver]}`)
  writeStepLoads(out, loads, parts)
  // NOE: since 2.14 asking for S also writes ccx's ERR field, a heuristic (30 × the spread of the
  // worst principal stress inside each element, in %), not an energy-norm estimate. Loadpath
  // computes its own error from the integration-point stresses (server recovery.ts).
  out.push("*NODE FILE", "U", "*EL FILE", "S, NOE")
  reactionSets.forEach((nodes, i) => {
    if (nodes.length > 0) out.push(`*NODE PRINT, NSET=${reactionSetName(i)}, TOTALS=YES`, "RF")
  })
  out.push("*EL PRINT, ELSET=EALL", "S")
  for (const part of parts) part.output?.(out)
  out.push("*END STEP")
}

/** A step's loads: the merged nodal forces, the body acceleration, then each part's step cards. */
export const writeStepLoads = (
  out: string[],
  loads: CompiledLoads,
  parts: readonly DeckPart[],
): void => {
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
  for (const part of parts) part.step?.(out)
}
