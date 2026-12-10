import { num } from "../cards.ts"
import type { SolverMesh, Vec3 } from "../types.ts"

/*
 * The one allocator of nodes and elements beyond the mesh (assemblies spec 07, README interface
 * I6): spider reference and rotation nodes, a shank's nodes, its knot stubs. They are numbered
 * after the mesh's, in the order asked for, so a deck is the same every time it is written.
 */

export interface Allocator {
  /** A new node at `at`; its 0-based index (the deck id is index + 1). */
  readonly node: (at: Vec3) => number
  /** A new element id, 0-based like the mesh's. */
  readonly element: () => number
  /** Every node allocated so far, in order. */
  readonly nodes: () => readonly { readonly index: number; readonly at: Vec3 }[]
}

export const allocator = (mesh: SolverMesh): Allocator => {
  const firstNode = mesh.nodes.length / 3
  let nextElement = mesh.elements.length / 10
  const made: { index: number; at: Vec3 }[] = []
  return {
    node: (at) => {
      const index = firstNode + made.length
      made.push({ index, at })
      return index
    },
    element: () => nextElement++,
    nodes: () => made,
  }
}

/** The `*NODE` card of nodes in set `set`, ids index + 1. */
export const writeNodes = (
  out: string[],
  set: string,
  nodes: readonly { readonly index: number; readonly at: Vec3 }[],
): void => {
  if (nodes.length === 0) return
  out.push(`*NODE, NSET=${set}`)
  for (const { index, at } of nodes)
    out.push(`${index + 1}, ${num(at[0])}, ${num(at[1])}, ${num(at[2])}`)
}

/** A `*NSET` card of 0-based nodes, ten to a line. */
export const writeNodeSet = (out: string[], set: string, nodes: readonly number[]): void => {
  out.push(`*NSET, NSET=${set}`)
  for (let i = 0; i < nodes.length; i += 10)
    out.push(
      nodes
        .slice(i, i + 10)
        .map((n) => `${n + 1},`)
        .join(" "),
    )
}
