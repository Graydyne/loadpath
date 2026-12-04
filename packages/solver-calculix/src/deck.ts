import type { CompiledConstraints } from "./constraints.ts"
import type { CompiledLoads } from "./loads.ts"
import { writeStaticBlock } from "./steps.ts"
import type { LinearSolver, Material, SolverMesh } from "./types.ts"

/** ccx reads numbers from fields of at most 20 characters: 12 significant digits fit. */
export const num = (x: number): string => x.toExponential(11)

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

export const reactionSetName = (support: number): string => `NR${support + 1}`

export interface DeckInput {
  readonly mesh: SolverMesh
  readonly material: Material
  readonly constraints: CompiledConstraints
  readonly loads: CompiledLoads
  /** Per support: the nodes whose reaction it reports (each node in at most one set). */
  readonly reactionSets: readonly (readonly number[])[]
  readonly solver: LinearSolver
}

/**
 * CalculiX input deck: the model (nodes, elements, material, sets, constraints) is shared by every
 * step kind; the step block comes from the step's entry in STEPS. Node and element ids are index + 1.
 */
export const writeDeck = ({
  mesh,
  material,
  constraints,
  loads,
  reactionSets,
  solver,
}: DeckInput): string => {
  const out: string[] = ["*HEADING", "Loadpath linear static"]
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
  out.push("*MATERIAL, NAME=MAT", "*ELASTIC", `${num(material.E)}, ${num(material.nu)}`)
  out.push("*DENSITY", num(material.density))
  out.push("*SOLID SECTION, ELSET=EALL, MATERIAL=MAT")

  reactionSets.forEach((nodes, i) => {
    if (nodes.length === 0) return
    out.push(`*NSET, NSET=${reactionSetName(i)}`)
    writeIdLines(
      out,
      nodes.map((n) => n + 1),
    )
  })

  for (const eq of constraints.equations) {
    out.push("*EQUATION", String(eq.terms.length))
    out.push(eq.terms.map((t) => `${eq.node + 1}, ${t.dof}, ${num(t.coef)}`).join(", "))
  }
  if (constraints.spc.length > 0) {
    out.push("*BOUNDARY")
    for (const { node, dof } of constraints.spc) out.push(`${node + 1}, ${dof}, ${dof}, 0`)
  }

  writeStaticBlock(out, { loads, reactionSets, solver })
  out.push("")
  return out.join("\n")
}
