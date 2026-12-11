import { num, reactionSetName } from "./cards.ts"
import type { CompiledLoads } from "./loads.ts"
import { norm, scale } from "./math.ts"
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
  /**
   * Whether the step is nonlinear (contact): it then runs in increments with contact controls,
   * and every output is written for its last increment only.
   */
  readonly contact: boolean
}

/**
 * Increments of a contact step (spec 05 §6): start at 10% of the load, never below 1e-5, at most
 * 25% (at least four increments, manual §6.7.8), at most 200 of them.
 */
const CONTACT_STATIC = "0.1, 1., 1.e-5, 0.25"
const CONTACT_MAX_INCREMENTS = 200
/**
 * `delcon` left at its default, `alea` 0: no random removal of contact elements after a
 * divergence, whose unseeded draw would make two runs of one deck differ (spike
 * `contact-determinism`, spec 05 §6, determinism).
 */
const CONTACT_CONTROLS = ["*CONTROLS, PARAMETERS=CONTACT", ", 0."]
/** Larger than any increment count, so only each step's last increment is written. */
const LAST_INCREMENT_ONLY = ", FREQUENCY=1000"

/** The number of `*STEP`s a static deck with these parts writes. */
export const staticSteps = (parts: readonly DeckPart[]): 1 | 2 =>
  parts.some((p) => p.twoStep !== undefined) ? 2 : 1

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
  { loads, reactionSets, solver, parts, contact }: StaticBlockInput,
): void => {
  const open = () => {
    if (!contact) {
      out.push("*STEP", `*STATIC, SOLVER=${SOLVER_KEYWORD[solver]}`)
      return
    }
    out.push(`*STEP, INC=${CONTACT_MAX_INCREMENTS}`, `*STATIC, SOLVER=${SOLVER_KEYWORD[solver]}`)
    out.push(CONTACT_STATIC)
    for (const line of CONTACT_CONTROLS) out.push(line)
  }
  const every = contact ? LAST_INCREMENT_ONLY : ""
  const reactions = () =>
    reactionSets.forEach((nodes, i) => {
      if (nodes.length > 0)
        out.push(`*NODE PRINT, NSET=${reactionSetName(i)}, TOTALS=YES${every}`, "RF")
    })
  const twoSteps = staticSteps(parts) === 2
  if (twoSteps) {
    // The first step: each part's own cards (a bolt's tightening), then what its end is read
    // from: the supports' totals, which balance an internal preload, and each part's outputs.
    open()
    for (const part of parts) part.twoStep?.first(out)
    reactions()
    if (contact) out.push(`*CONTACT FILE${every}`, "CSTR, CDIS")
    for (const part of parts) part.firstOutput?.(out)
    out.push("*END STEP")
  }
  open()
  // Every step after the first holds what it ended with (a tightened bolt stays tight).
  if (twoSteps) for (const part of parts) part.twoStep?.hold(out)
  writeStepLoads(out, loads, parts)
  // NOE: since 2.14 asking for S also writes ccx's ERR field, a heuristic (30 × the spread of the
  // worst principal stress inside each element, in %), not an energy-norm estimate. Loadpath
  // computes its own error from the integration-point stresses (server recovery.ts).
  out.push(`*NODE FILE${every}`, "U", `*EL FILE${every}`, "S, NOE")
  reactions()
  out.push(`*EL PRINT, ELSET=EALL${every}`, "S")
  if (contact) out.push(`*CONTACT FILE${every}`, "CSTR, CDIS")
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
    const [dx, dy, dz] = scale(loads.gravity, 1 / g)
    out.push("*DLOAD", `EALL, GRAV, ${num(g)}, ${num(dx)}, ${num(dy)}, ${num(dz)}`)
  }
  for (const part of parts) part.step?.(out)
}
