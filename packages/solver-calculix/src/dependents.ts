import { type Equation, dependentKey } from "./equations.ts"
import { badRequest } from "./parts/types.ts"
import type { SolverError } from "./types.ts"

/*
 * The guard against a node constrained twice (assemblies spec 07, section 10): every dof that a
 * support holds (`*BOUNDARY`), an equation makes dependent (supports, spiders, shank ends) or a
 * tie makes a slave, once, before any deck is written. ccx's answer to a repeat is an error at
 * best and, for a tie's slave node in an equation, a model it changes without saying so. The
 * study refuses the usual cause in words first (ConnectorOnSupportedFace); this catches the rest.
 */

export interface Dependents {
  /** Single-dof supports. */
  readonly spc: readonly { readonly node: number; readonly dof: 1 | 2 | 3 }[]
  readonly equations: readonly Equation[]
  /** Each tie's slave nodes: ccx makes their three translations dependent. */
  readonly tieSlaves: readonly (readonly number[])[]
  /** Nodes a connector's spider makes dependent: no tie may take one as a slave. */
  readonly spiders: ReadonlySet<number>
}

const repeat = (key: string, by: string, was: string) =>
  badRequest(
    `Node ${Number(key.split(":")[0]) + 1} is constrained twice in direction ${key.split(":")[1]}, by ${was} and by ${by}.`,
    "Keep a connector's faces off faces that a support, a bonded joint or another connector already holds.",
  )

/** BadRequest naming the first node a second constraint claims; undefined when none does. */
export const repeatedDependent = ({
  spc,
  equations,
  tieSlaves,
  spiders,
}: Dependents): SolverError | undefined => {
  const claimed = new Map<string, string>()
  const claim = (key: string, by: string): string | undefined => {
    const was = claimed.get(key)
    if (was !== undefined) return was
    claimed.set(key, by)
    return undefined
  }
  for (const { node, dof } of spc) {
    const was = claim(`${node}:${dof}`, "a support")
    if (was !== undefined) return repeat(`${node}:${dof}`, "a support", was)
  }
  for (const eq of equations) {
    const key = dependentKey(eq)
    const was = claim(key, "an equation")
    if (was !== undefined) return repeat(key, "an equation", was)
  }
  // A support may hold a slave node (ccx leaves it out of the tie); a spider's node may not be one.
  for (const nodes of tieSlaves)
    for (const node of nodes)
      if (spiders.has(node)) return repeat(`${node}:1`, "a bonded joint", "a connector")
  return undefined
}
