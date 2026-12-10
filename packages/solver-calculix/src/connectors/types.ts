import type { PartialCoupling } from "../constraints.ts"
import { nodeAt } from "../faces.ts"
import { add, cross, sub } from "../math.ts"
import type { DeckPart } from "../parts/types.ts"
import type { Connector, ConnectorForces, SolverMesh, Vec3 } from "../types.ts"
import type { Allocator } from "./nodes.ts"

/** What a run printed that a connector's forces are read from. */
export interface Printed {
  /** ccx's RF at every printed node: the force acting on the body there. */
  readonly nodeForces: ReadonlyMap<number, readonly [number, number, number]>
  /** ccx's U at every node printed by set (the connectors' plain nodes). */
  readonly nodeDisplacements: ReadonlyMap<number, readonly [number, number, number]>
  /** The applied loads as nodal forces, to take out of RF where a load shares a spider's node. */
  readonly loads: ReadonlyMap<number, Vec3>
}

export interface CompiledConnector {
  readonly part: DeckPart
  /** Face nodes the spiders make dependent, all three translations. */
  readonly dependent: readonly number[]
  /** Node groups that move as one rigid piece, for the rigid-body check. */
  readonly joins: readonly (readonly number[])[]
  /** Directions held between two bodies when not all six are, for the rigid-body check. */
  readonly couplings: readonly PartialCoupling[]
  readonly read: (printed: Printed) => ConnectorForces
}

export type ConnectorKind = Connector["kind"]
type ConnectorOf<K extends ConnectorKind> = Extract<Connector, { readonly kind: K }>

/** What each connector kind writes, one file per kind; table.ts keys them by kind. */
export interface ConnectorWriter<K extends ConnectorKind> {
  readonly compile: (
    connector: ConnectorOf<K>,
    index: number,
    mesh: SolverMesh,
    allocate: Allocator,
  ) => CompiledConnector
}

/** The connector's set and element names start with this ("C3" for the third). */
export const connectorName = (index: number): string => `C${index + 1}`

/**
 * The force a spider end applies to its body (Σ RF − applied load over its nodes, N) and its
 * moment about `centre`, N·mm. RF at a spider's node is the force on the body there: what the
 * elements need, which is the spider's pull plus any load on that node.
 */
export const endForce = (
  mesh: SolverMesh,
  nodes: readonly number[],
  printed: Printed,
  centre: Vec3,
): { force: Vec3; moment: Vec3 } => {
  let force: Vec3 = [0, 0, 0]
  let moment: Vec3 = [0, 0, 0]
  for (const n of nodes) {
    const rf = printed.nodeForces.get(n) ?? [Number.NaN, Number.NaN, Number.NaN]
    const f = sub(rf, printed.loads.get(n) ?? [0, 0, 0])
    force = add(force, f)
    moment = add(moment, cross(sub(nodeAt(mesh, n), centre), f))
  }
  return { force, moment }
}

/** The printed displacement of a plain node, NaN when ccx did not print it. */
export const printedU = (printed: Printed, node: number): Vec3 => {
  const u = printed.nodeDisplacements.get(node)
  return u === undefined ? [Number.NaN, Number.NaN, Number.NaN] : [u[0], u[1], u[2]]
}

/** `*NODE PRINT` of RF on a spider end's nodes, read by `endForce`. */
export const printForces = (out: string[], set: string): void => {
  out.push(`*NODE PRINT, NSET=${set}`, "RF")
}
