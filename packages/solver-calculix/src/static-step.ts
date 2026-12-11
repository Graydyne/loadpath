import { num, reactionSetName } from "./cards.ts"
import type { CompiledLoads } from "./loads.ts"
import { norm, scale } from "./math.ts"
import type { DeckPart } from "./parts/types.ts"
import type { LinearSolver, NonlinearControls } from "./types.ts"

/**
 * How a static step steps its load: in one go (linear), or in increments because contact, a
 * plastic material or large deformation makes it nonlinear (solve.ts builds it from the request).
 */
export interface Stepping {
  /** Contact pairs: the contact controls are written. */
  readonly contact: boolean
  /** Nonlinear stepping (plasticity, large deformation, unloading); null for linear or contact only. */
  readonly nonlinear: NonlinearControls | null
  /** A material with a plastic curve: its equivalent plastic strain (PEEQ) is written too. */
  readonly plastic: boolean
}

/** What a static step block needs from the compiled model. */
export interface StaticBlockInput {
  readonly loads: CompiledLoads
  /** Per support: the nodes whose reaction it reports. */
  readonly reactionSets: readonly (readonly number[])[]
  readonly solver: LinearSolver
  /** Their step cards follow the loads; their output requests follow the readers'. */
  readonly parts: readonly DeckPart[]
  readonly stepping: Stepping
}

/**
 * Increments of a contact step (spec 05 §6): start at 10% of the load, never below 1e-5, at most
 * 25% (at least four increments, manual §6.7.8), at most 200 of them. A nonlinear step (PRD H10)
 * takes at most its own largest increment (10% normally: at least ten increments, so plastic flow
 * and large rotations are followed along the load path), and at most 500 of them, since the check
 * that halves the increment needs twice as many and a yielding part cuts back more.
 */
const CONTACT_STATIC = "0.1, 1., 1.e-5, 0.25"
const CONTACT_MAX_INCREMENT = 0.25
const FIRST_INCREMENT = 0.1
const MIN_INCREMENT = 1e-5
const CONTACT_MAX_INCREMENTS = 200
const NONLINEAR_MAX_INCREMENTS = 500
/**
 * `delcon` left at its default, `alea` 0: no random removal of contact elements after a
 * divergence, whose unseeded draw would make two runs of one deck differ (spike
 * `contact-determinism`, spec 05 §6, determinism).
 */
const CONTACT_CONTROLS = ["*CONTROLS, PARAMETERS=CONTACT", ", 0."]
/** Larger than any increment count, so only each step's last increment is written. */
const LAST_INCREMENT_ONLY = ", FREQUENCY=1000"

/** Whether a step with this stepping runs in increments. */
export const incremental = (s: Stepping): boolean => s.contact || s.nonlinear !== null

/** The number of `*STEP`s a static deck with these parts and stepping writes. */
export const staticSteps = (parts: readonly DeckPart[], stepping: Stepping): number =>
  (parts.some((p) => p.twoStep !== undefined) ? 2 : 1) + (stepping.nonlinear?.unload ? 1 : 0)

/** The step that carries the loads: the last, or the one before an unload step. */
export const loadedStep = (parts: readonly DeckPart[], stepping: Stepping): number =>
  staticSteps(parts, stepping) - (stepping.nonlinear?.unload ? 1 : 0)

export const SOLVER_KEYWORD: { readonly [K in LinearSolver]: string } = {
  pastix: "PASTIX",
  spooles: "SPOOLES",
  "iterative-scaling": "ITERATIVE SCALING",
}

/**
 * Appends the `*STEP` blocks of a static solve to the deck: a first step when a part tightens
 * or presses, the step with the loads and the outputs the readers expect, and with unloading a
 * last step that takes every load off. It writes into `out` rather than returning lines, because
 * a fine mesh's block has hundreds of thousands of them and spreading those into `push` overflows
 * the stack.
 */
export const writeStaticBlock = (
  out: string[],
  { loads, reactionSets, solver, parts, stepping }: StaticBlockInput,
): void => {
  const stepped = incremental(stepping)
  const nonlinear = stepping.nonlinear
  const open = () => {
    if (!stepped) {
      out.push("*STEP", `*STATIC, SOLVER=${SOLVER_KEYWORD[solver]}`)
      return
    }
    if (nonlinear === null) {
      out.push(
        `*STEP, INC=${CONTACT_MAX_INCREMENTS}`,
        `*STATIC, SOLVER=${SOLVER_KEYWORD[solver]}`,
        CONTACT_STATIC,
      )
    } else {
      const most = Math.min(stepping.contact ? CONTACT_MAX_INCREMENT : 1, nonlinear.maxIncrement)
      out.push(
        `*STEP${nonlinear.largeDeformation ? ", NLGEOM" : ""}, INC=${NONLINEAR_MAX_INCREMENTS}`,
        `*STATIC, SOLVER=${SOLVER_KEYWORD[solver]}`,
        `${num(Math.min(FIRST_INCREMENT, most))}, 1., ${num(MIN_INCREMENT)}, ${num(most)}`,
      )
    }
    if (stepping.contact) for (const line of CONTACT_CONTROLS) out.push(line)
  }
  const every = stepped ? LAST_INCREMENT_ONLY : ""
  const reactions = () =>
    reactionSets.forEach((nodes, i) => {
      if (nodes.length > 0)
        out.push(`*NODE PRINT, NSET=${reactionSetName(i)}, TOTALS=YES${every}`, "RF")
    })
  const twoSteps = parts.some((p) => p.twoStep !== undefined)
  if (twoSteps) {
    // The first step: each part's own cards (a bolt's tightening), then what its end is read
    // from: the supports' totals, which balance an internal preload, and each part's outputs.
    open()
    for (const part of parts) part.twoStep?.first(out)
    reactions()
    if (stepping.contact) out.push(`*CONTACT FILE${every}`, "CSTR, CDIS")
    for (const part of parts) part.firstOutput?.(out)
    out.push("*END STEP")
  }
  // Every step after the first holds what it ended with (a tightened bolt stays tight).
  const hold = () => {
    if (twoSteps) for (const part of parts) part.twoStep?.hold(out)
  }
  open()
  hold()
  writeStepLoads(out, loads, parts)
  // NOE: since 2.14 asking for S also writes ccx's ERR field, a heuristic (30 × the spread of the
  // worst principal stress inside each element, in %), not an energy-norm estimate. Loadpath
  // computes its own error from the integration-point stresses (server recovery.ts).
  const elementFields = stepping.plastic ? "S, PEEQ, NOE" : "S, NOE"
  out.push(`*NODE FILE${every}`, "U", `*EL FILE${every}`, elementFields)
  reactions()
  out.push(`*EL PRINT, ELSET=EALL${every}`, "S")
  if (stepping.contact) out.push(`*CONTACT FILE${every}`, "CSTR, CDIS")
  for (const part of parts) part.output?.(out)
  out.push("*END STEP")
  if (nonlinear?.unload !== true) return
  // The unload step: every load off, ramped down over the step (ccx ramps from the last step's
  // value to the new one), supports and tightened bolts kept. Only the fields are written: the
  // readers take the loaded step's printed forces, contact and stresses from the step before.
  open()
  hold()
  out.push("*CLOAD, OP=NEW")
  if (loads.gravity !== undefined && norm(loads.gravity) > 0) out.push("*DLOAD, OP=NEW")
  out.push(`*NODE FILE${every}`, "U", `*EL FILE${every}`, elementFields)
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
