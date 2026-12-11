import { num } from "../cards.ts"
import type { Equation, KnottedBeamNode, Term } from "../equations.ts"
import { unit } from "../math.ts"
import type { TwoStep } from "../parts/types.ts"
import type { Vec3 } from "../types.ts"

/*
 * A bolt's preload (assemblies spec 09 §6, as built): the shank's head end is joined to the head's
 * spider as spec 08 joins it, except along the bolt's axis, where the gap between them is a
 * pretension node's dof 1. A `*CLOAD` of the preload on that node in the first step tightens the
 * bolt; `*BOUNDARY, FIXED` on it in every step after holds the tightening, so the second step loads
 * a tightened bolt, never a constant force. Across the axis and in rotation the end stays rigid, so
 * shear, bending and twist pass whatever way the bolt points.
 *
 * Why not ccx's `*PRE-TENSION SECTION` at mid-grip (the spec's first route, spike pretension-beam):
 * in a contact step, any equation whose dependent dof is a knotted beam node, ccx's own pretension
 * equation included, makes CalculiX 2.24 fail (the matrix singular from the second iteration, or no
 * convergence in 60), because a knot is a nonlinear MPC that contact's re-built matrix structure
 * cascades wrongly (nonlingeo.c). Every dependent here is a plain node, and the knot only ever an
 * independent term. A cut at the head is the same bolt as a cut at mid-grip: the shank is one
 * prismatic beam, and the pretension node is its only axial freedom.
 *
 * This is the one maker of a preloaded end, so its axial freedom never comes without its lock.
 */

/** Below this, a coefficient is round-off of a unit axis and left out. */
const ZERO = 1e-12

/** The spider's two plain nodes a shank end joins: translations, and rotations as translations. */
export interface SpiderNodes {
  readonly ref: number
  readonly rot: number
}

export interface PreloadedEnd {
  /** Six equations: the end rigid across the axis and in rotation, the pretension along it. */
  readonly equations: readonly Equation[]
  /** Tighten in the first step; hold the gap where it ended in every step after. */
  readonly steps: TwoStep
}

/** The largest component of `a`, 0-based. */
const largest = (a: Vec3): 0 | 1 | 2 => {
  const m = [0, 1, 2].reduce((k, j) => (Math.abs(a[j] ?? 0) > Math.abs(a[k] ?? 0) ? j : k), 0)
  return m === 1 ? 1 : m === 2 ? 2 : 0
}

const DOFS = [1, 2, 3] as const
const TURNS = [4, 5, 6] as const
const dof = (k: 0 | 1 | 2): 1 | 2 | 3 => DOFS[k]

/**
 * The shank end `end` joined to the spider `spider` of the head, with the pretension node `node`
 * (a plain node the caller allocates and writes) between them along `axis` (head to nut), and the
 * preload `preload`, N. With Δu = u_R − u_end: rows j ≠ m of (I − a aᵀ) Δu = 0 (R's dof j
 * dependent, its coefficient 1 − a_j² at least 1/2 as |a_j| ≤ |a_m|), a · Δu − u_p = 0 (R's dof m
 * dependent: a positive u_p moves the head towards the nut, so a positive force on it is tension),
 * and Θ_k = θ_end,k.
 */
export const preloadedEnd = (
  end: KnottedBeamNode,
  spider: SpiderNodes,
  node: number,
  axis: Vec3,
  preload: number,
): PreloadedEnd => {
  const a = unit(axis)
  const m = largest(a)
  const pair = (coef: (i: 0 | 1 | 2) => number, first: 0 | 1 | 2): Term[] => {
    const terms: Term[] = [{ node: spider.ref, dof: dof(first), coef: coef(first) }]
    for (const i of [0, 1, 2] as const)
      if (i !== first && Math.abs(coef(i)) > ZERO)
        terms.push({ node: spider.ref, dof: dof(i), coef: coef(i) })
    for (const i of [0, 1, 2] as const)
      if (Math.abs(coef(i)) > ZERO) terms.push({ node: end, dof: dof(i), coef: -coef(i) })
    return terms
  }
  const equations: Equation[] = []
  for (const j of [0, 1, 2] as const) {
    const terms =
      j === m
        ? [...pair((i) => a[i] ?? 0, m), { node, dof: 1 as const, coef: -1 }]
        : pair((i) => (i === j ? 1 : 0) - (a[j] ?? 0) * (a[i] ?? 0), j)
    const [first, ...rest] = terms
    if (first !== undefined) equations.push({ terms: [first, ...rest] })
  }
  for (const k of [0, 1, 2] as const)
    equations.push({
      terms: [
        { node: spider.rot, dof: dof(k), coef: 1 },
        { node: end, dof: TURNS[k], coef: -1 },
      ],
    })
  return {
    equations,
    steps: {
      first: (out) => out.push("*CLOAD", `${node + 1}, 1, ${num(preload)}`),
      // FIXED freezes the gap at the end of the step before (manual, *BOUNDARY). The first step's
      // force stays on the now held dof, where it does nothing (checked on ccx 2.24).
      hold: (out) => out.push("*BOUNDARY, FIXED", `${node + 1}, 1, 1`),
    },
  }
}
