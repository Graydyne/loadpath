import type { CompiledLoads } from "./loads.ts"
import { num, reactionSetName } from "./cards.ts"
import { type CompiledConstraints, supportEquations } from "./constraints.ts"
import { writeEquations } from "./equations.ts"
import type { DeckPart } from "./parts/types.ts"
import { type Stepping, writeStaticBlock } from "./static-step.ts"
import { writeMaterials } from "./materials.ts"
import type { LinearSolver, MaterialCards, SolverMaterials, SolverMesh } from "./types.ts"

/** Appends `ids` ten to a line; into `out`, as a set can hold every node of the mesh. */
const writeIdLines = (out: string[], ids: readonly number[]): void => {
  for (let i = 0; i < ids.length; i += 10) {
    out.push(
      ids
        .slice(i, i + 10)
        .map((id) => `${id},`)
        .join(" "),
    )
  }
}

export interface DeckInput {
  readonly mesh: SolverMesh
  readonly materials: SolverMaterials
  readonly constraints: CompiledConstraints
  readonly loads: CompiledLoads
  /** Per support: the nodes whose reaction it reports (each node in at most one set). */
  readonly reactionSets: readonly (readonly number[])[]
  readonly solver: LinearSolver
  /** Every request item's part, supports then loads, in request order: their own cards. */
  readonly parts: readonly DeckPart[]
  /** How the load is stepped (static-step.ts). Default: one linear step. */
  readonly stepping?: Stepping
  /** Property cards beyond the elastic ones; default none (materials.ts ELASTIC_ONLY). */
  readonly materialCards?: MaterialCards
  /** Model cards written after the constraints, before `*STEP` (a heat step's set-up). */
  readonly preStep?: (out: string[]) => void
}

const LINEAR: Stepping = { contact: false, nonlinear: null, plastic: false }

/**
 * CalculiX input deck, a fixed order of sections: heading, nodes, elements, material and section,
 * reaction sets, each part's model cards, the merged constraints, then the step block (the step's
 * entry in STEPS) with each part's step and output cards. The rows, forces and accelerations of
 * the parts arrive merged (`constraints`, `loads`). Node and element ids are index + 1.
 */
export const writeDeck = (input: DeckInput): string =>
  writeStepDeck(
    input,
    (input.stepping?.nonlinear ?? null) === null
      ? "Loadpath linear static"
      : "Loadpath nonlinear static",
    (out) =>
      writeStaticBlock(out, {
        loads: input.loads,
        reactionSets: input.reactionSets,
        solver: input.solver,
        parts: input.parts,
        stepping: input.stepping ?? LINEAR,
      }),
  )

/** The model part of a deck: everything before its `*STEP` block. */
export type DeckModel = Pick<
  DeckInput,
  "mesh" | "materials" | "constraints" | "reactionSets" | "parts" | "materialCards" | "preStep"
>

/**
 * The shared model, then one step block: `writeBlock` appends `*STEP` ... `*END STEP` into `out`
 * (for the reason static-step.ts gives).
 */
export const writeStepDeck = (
  { mesh, materials, constraints, reactionSets, parts, materialCards, preStep }: DeckModel,
  heading: string,
  writeBlock: (out: string[]) => void,
): string => {
  const out: string[] = ["*HEADING", heading]
  out.push("*NODE, NSET=NALL")
  const nodeCount = mesh.nodes.length / 3
  for (let i = 0; i < nodeCount; i++) {
    out.push(
      `${i + 1}, ${num(mesh.nodes[3 * i] ?? 0)}, ${num(mesh.nodes[3 * i + 1] ?? 0)}, ${num(mesh.nodes[3 * i + 2] ?? 0)}`,
    )
  }
  out.push("*ELEMENT, TYPE=C3D10, ELSET=EALL")
  const elementCount = mesh.elements.length / 10
  for (let e = 0; e < elementCount; e++) {
    const ids = Array.from(mesh.elements.subarray(10 * e, 10 * e + 10), (n) => n + 1)
    out.push(`${e + 1}, ${ids.join(", ")}`)
  }
  writeMaterials(out, materials, materialCards)

  reactionSets.forEach((nodes, i) => {
    if (nodes.length === 0) return
    out.push(`*NSET, NSET=${reactionSetName(i)}`)
    writeIdLines(
      out,
      nodes.map((n) => n + 1),
    )
  })

  for (const part of parts) part.model?.(out)

  writeEquations(out, [
    ...supportEquations(constraints),
    ...parts.flatMap((part) => part.equations ?? []),
  ])
  if (constraints.spc.length > 0) {
    out.push("*BOUNDARY")
    for (const { node, dof } of constraints.spc) out.push(`${node + 1}, ${dof}, ${dof}, 0`)
  }
  preStep?.(out)

  writeBlock(out)
  out.push("")
  return out.join("\n")
}
