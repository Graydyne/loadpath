import { sub } from "../math.ts"
import { badRequest } from "../parts/types.ts"
import type { Connector, ConnectorEnd, SolverError, SolverMesh, Vec3 } from "../types.ts"
import { BOLT_WRITER } from "./bolt.ts"
import type { Allocator } from "./nodes.ts"
import { RIGID_WRITER } from "./rigid.ts"
import { SPRING_WRITER } from "./spring.ts"
import type { CompiledConnector, ConnectorKind, ConnectorWriter } from "./types.ts"

/** What each solver connector kind writes, keyed by the request's Connector union. */
const CONNECTOR_DECK: { readonly [K in ConnectorKind]: ConnectorWriter<K> } = {
  spring: SPRING_WRITER,
  rigid: RIGID_WRITER,
  bolt: BOLT_WRITER,
}

const writerOf = <K extends ConnectorKind>(
  c: Connector & { readonly kind: K },
): ConnectorWriter<K> => CONNECTOR_DECK[c.kind]

const endsOf = (c: Connector): readonly ConnectorEnd[] => {
  switch (c.kind) {
    case "spring":
      return [c.from, c.to]
    case "rigid":
      return c.groups
    case "bolt":
      return [c.head, c.nut]
  }
}

const finite = (v: Vec3) => v.every(Number.isFinite)

/** Values the request's types cannot rule out, checked once at the boundary. */
export const connectorProblem = (
  c: Connector,
  index: number,
  nodeCount: number,
): SolverError | undefined => {
  const ends = endsOf(c)
  if (
    ends.some(
      (e) =>
        e.nodes.length < 3 || e.nodes.some((n) => !Number.isInteger(n) || n < 0 || n >= nodeCount),
    )
  )
    return badRequest(
      `Connector ${index + 1} has an end with fewer than three nodes or a node out of range.`,
      "Resolve each end of the connector to the nodes of faces of this mesh.",
    )
  const numbers =
    c.kind === "spring"
      ? finite(c.centre) &&
        c.axes.every(finite) &&
        Object.values(c.stiffness).every((k) => Number.isFinite(k) && k >= 0)
      : c.kind === "rigid"
        ? finite(c.centre)
        : finite(c.headAt) &&
          finite(c.nutAt) &&
          c.diameter > 0 &&
          c.material.E > 0 &&
          c.material.nu > -1 &&
          c.material.nu < 0.5 &&
          Math.hypot(...sub(c.headAt, c.nutAt)) > 0
  return numbers
    ? undefined
    : badRequest(
        `Connector ${index + 1} has a value that is not a finite number in range.`,
        "Pass finite positions in mm, stiffness ≥ 0 and a bolt with a diameter, E > 0 and two distinct ends.",
      )
}

/**
 * The connector without the nodes a support already holds: a spider's face often shares an edge
 * with a held face (a spring's pad beside a fixed root), and a node cannot be held twice. Those
 * nodes follow their support; the spider holds the rest. An end left with fewer than three nodes
 * cannot be a spider, so that is refused.
 */
export const withoutHeld = (
  c: Connector,
  index: number,
  held: ReadonlySet<number>,
): Connector | SolverError => {
  const keep = (e: ConnectorEnd): ConnectorEnd => ({ nodes: e.nodes.filter((n) => !held.has(n)) })
  const next: Connector =
    c.kind === "spring"
      ? { ...c, from: keep(c.from), to: keep(c.to) }
      : c.kind === "rigid"
        ? { ...c, groups: [keep(c.groups[0]), ...c.groups.slice(1).map(keep)] }
        : { ...c, head: keep(c.head), nut: keep(c.nut) }
  return endsOf(next).some((e) => e.nodes.length < 3)
    ? badRequest(
        `Connector ${index + 1} has an end whose faces a support holds all of.`,
        "Put the connector on faces no support holds, or take the support off them.",
      )
    : next
}

/** Every connector compiled, in request order, numbering its nodes after the mesh's. */
export const compileConnectors = (
  connectors: readonly Connector[],
  mesh: SolverMesh,
  allocate: Allocator,
): CompiledConnector[] => connectors.map((c, i) => writerOf(c).compile(c, i, mesh, allocate))
