import type { Equation, Term } from "../equations.ts"
import { nodeAt } from "../faces.ts"
import { norm, sub } from "../math.ts"
import type { SolverMesh, Vec3 } from "../types.ts"

/*
 * The linear rigid spider every connector end is (assemblies spec 07, section 2): for each face
 * node i and direction j, u_i − u_R − (θ × (x_i − x_R)) = 0, with R a plain reference node and Θ a
 * plain node whose three translations carry θ. Exact for small displacements, written as ordinary
 * equations whose dependent term is the face node's dof, so ccx prints plain displacements for R
 * and Θ. CalculiX's own couplings do not serve: a `*DISTRIBUTING` reference node does not move
 * (manual §7.41), and its kinematic coupling and `*RIGID BODY` are nonlinear MPCs.
 */

export interface Spider {
  /** Face nodes (dependent), 0-based. */
  readonly nodes: readonly number[]
  /** Reference node: its translations are the spider's. */
  readonly ref: number
  /** Rotation node: its translations are the spider's rotations, rad. */
  readonly rot: number
  /** Where R is. */
  readonly at: Vec3
}

/** Below this share of the arm, a rotation term is round-off and left out. */
const ZERO = 1e-12

/**
 * The spider's equations, three per face node. The x row is u_x − R_x − (θ_y r_z − θ_z r_y) = 0,
 * so Θ's dof 2 has −r_z and dof 3 +r_y; y and z likewise.
 */
export const spiderEquations = (s: Spider, mesh: SolverMesh): Equation[] => {
  const out: Equation[] = []
  for (const node of s.nodes) {
    const r = sub(nodeAt(mesh, node), s.at)
    const small = ZERO * Math.max(norm(r), 1)
    const rows: readonly (readonly [1 | 2 | 3, readonly (readonly [1 | 2 | 3, number])[]])[] = [
      [
        1,
        [
          [2, -r[2]],
          [3, r[1]],
        ],
      ],
      [
        2,
        [
          [3, -r[0]],
          [1, r[2]],
        ],
      ],
      [
        3,
        [
          [1, -r[1]],
          [2, r[0]],
        ],
      ],
    ]
    for (const [dof, turns] of rows) {
      const rest: Term[] = [{ node: s.ref, dof, coef: -1 }]
      for (const [k, c] of turns)
        if (Math.abs(c) > small) rest.push({ node: s.rot, dof: k, coef: c })
      out.push({ terms: [{ node, dof, coef: 1 }, ...rest] })
    }
  }
  return out
}
