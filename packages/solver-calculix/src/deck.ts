import type { CompiledConstraints } from "./constraints.ts"
import type { CompiledLoads } from "./loads.ts"
import { norm } from "./math.ts"
import type { LinearSolver, Material, SolverMesh } from "./types.ts"

/** ccx reads numbers from fields of at most 20 characters: 12 significant digits fit. */
const num = (x: number): string => x.toExponential(11)

const idLines = (ids: readonly number[]): string[] => {
  const lines: string[] = []
  for (let i = 0; i < ids.length; i += 10) {
    lines.push(
      ids
        .slice(i, i + 10)
        .map((id) => `${id},`)
        .join(" "),
    )
  }
  return lines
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

const SOLVER_KEYWORD: Record<LinearSolver, string> = {
  pastix: "PASTIX",
  spooles: "SPOOLES",
  "iterative-scaling": "ITERATIVE SCALING",
}

/** CalculiX input deck for a linear static step. Node and element ids are index + 1. */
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
    out.push(`*NSET, NSET=${reactionSetName(i)}`, ...idLines(nodes.map((n) => n + 1)))
  })

  for (const eq of constraints.equations) {
    out.push("*EQUATION", String(eq.terms.length))
    out.push(eq.terms.map((t) => `${eq.node + 1}, ${t.dof}, ${num(t.coef)}`).join(", "))
  }
  if (constraints.spc.length > 0) {
    out.push("*BOUNDARY")
    for (const { node, dof } of constraints.spc) out.push(`${node + 1}, ${dof}, ${dof}, 0`)
  }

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
  out.push("*NODE FILE", "U", "*EL FILE", "S")
  reactionSets.forEach((nodes, i) => {
    if (nodes.length > 0) out.push(`*NODE PRINT, NSET=${reactionSetName(i)}, TOTALS=YES`, "RF")
  })
  out.push("*EL PRINT, ELSET=EALL", "S")
  out.push("*END STEP", "")
  return out.join("\n")
}
