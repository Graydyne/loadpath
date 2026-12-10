import { type PointForce, balance, forceScale } from "@loadpath/solver-calculix"
import type { ResultSummary, Vec3 } from "@loadpath/contracts"
import { formatPercent } from "@loadpath/contracts"
import { POINT_DERIVATIVES, POINT_WEIGHT, type RecoveryMesh } from "./stress-recovery.ts"

/*
 * Body balance (assemblies spec 01 §7, spec 03): on a part of several bodies, each body on its
 * own must be in equilibrium under the loads and supports on it and the forces its bonded joints
 * pass to it. The joint forces are each body's own internal nodal forces on its joint nodes,
 * ∫ Bᵀσ dV over its elements from the integration-point stress, so they are worked out apart from
 * the reactions ccx reports: a reaction that also carries a joint's force (a held node on a tie),
 * or a joint that passes less than it should, leaves a body out of balance.
 */

type Check = ResultSummary["quality"]["checks"][number]

const NODES = 10
const STRESS = 6
const POINTS = 4

const PASS = 1e-3
const WARN = 1e-2

const g = (r: readonly number[], i: number): number => r[i] ?? 0

/** Inverse of a 3×3 matrix (rows), with its determinant. */
const inverse = (m: readonly (readonly number[])[]): { inv: number[][]; det: number } => {
  const [a = [], b = [], c = []] = m
  const det =
    g(a, 0) * (g(b, 1) * g(c, 2) - g(b, 2) * g(c, 1)) -
    g(a, 1) * (g(b, 0) * g(c, 2) - g(b, 2) * g(c, 0)) +
    g(a, 2) * (g(b, 0) * g(c, 1) - g(b, 1) * g(c, 0))
  const inv = [
    [
      g(b, 1) * g(c, 2) - g(b, 2) * g(c, 1),
      g(a, 2) * g(c, 1) - g(a, 1) * g(c, 2),
      g(a, 1) * g(b, 2) - g(a, 2) * g(b, 1),
    ],
    [
      g(b, 2) * g(c, 0) - g(b, 0) * g(c, 2),
      g(a, 0) * g(c, 2) - g(a, 2) * g(c, 0),
      g(a, 2) * g(b, 0) - g(a, 0) * g(b, 2),
    ],
    [
      g(b, 0) * g(c, 1) - g(b, 1) * g(c, 0),
      g(a, 1) * g(c, 0) - g(a, 0) * g(c, 1),
      g(a, 0) * g(b, 1) - g(a, 1) * g(b, 0),
    ],
  ].map((row) => row.map((v) => v / det))
  return { inv, det }
}

/**
 * Each node's internal force from the elements `inBody` accepts, N: Σₑ ∫ Bᵀσ dV by ccx's 4-point
 * rule, the rule ccx integrates the stiffness with, so on a solved model it equals K u there.
 * Stress per point in ccx order xx yy zz xy yz zx.
 */
const internalForces = (
  mesh: RecoveryMesh,
  integrationStress: Float64Array,
  inBody: (element: number) => boolean,
): Map<number, Vec3> => {
  const out = new Map<number, Vec3>()
  const elements = mesh.elements.length / NODES
  const x = (n: number, c: number) => mesh.nodes[3 * n + c] ?? 0
  for (let e = 0; e < elements; e++) {
    if (!inBody(e)) continue
    const node = (j: number) => mesh.elements[NODES * e + j] ?? 0
    const forces = Array.from({ length: NODES }, () => [0, 0, 0])
    for (let p = 0; p < POINTS; p++) {
      const dN = POINT_DERIVATIVES[p] ?? []
      // J[k][c] = ∂x_c/∂ξ_k.
      const J = [0, 1, 2].map((k) =>
        [0, 1, 2].map((c) => {
          let s = 0
          for (let j = 0; j < NODES; j++) s += (dN[k]?.[j] ?? 0) * x(node(j), c)
          return s
        }),
      )
      const { inv, det } = inverse(J)
      const o = (POINTS * e + p) * STRESS
      const s = (k: number) => integrationStress[o + k] ?? 0
      // σ as a matrix from xx yy zz xy yz zx.
      const sigma = [
        [s(0), s(3), s(5)],
        [s(3), s(1), s(4)],
        [s(5), s(4), s(2)],
      ]
      const w = POINT_WEIGHT * det
      for (let j = 0; j < NODES; j++) {
        // ∂N/∂x_d = Σ_k (J⁻¹)[d][k] ∂N/∂ξ_k.
        const grad = [0, 1, 2].map((d) =>
          [0, 1, 2].reduce((acc, k) => acc + (inv[d]?.[k] ?? 0) * (dN[k]?.[j] ?? 0), 0),
        )
        const f = forces[j] ?? [0, 0, 0]
        for (let c = 0; c < 3; c++)
          f[c] =
            (f[c] ?? 0) +
            w * [0, 1, 2].reduce((acc, d) => acc + (sigma[c]?.[d] ?? 0) * (grad[d] ?? 0), 0)
      }
    }
    forces.forEach((f, j) => {
      const n = node(j)
      const was = out.get(n) ?? [0, 0, 0]
      out.set(n, [was[0] + (f[0] ?? 0), was[1] + (f[1] ?? 0), was[2] + (f[2] ?? 0)])
    })
  }
  return out
}

/** What the check reads of a solved model. */
interface BalanceInput {
  readonly mesh: RecoveryMesh & { readonly bodies: { readonly elementBody: Uint16Array } }
  readonly bodyCount: number
  readonly integrationStress: Float64Array
  readonly nodalLoads: ReadonlyMap<number, Vec3>
  readonly nodalReactions: ReadonlyMap<number, Vec3>
  /** Nodes on a tie's faces, either side: the joint passes force there. */
  readonly tieNodes: ReadonlySet<number>
  /**
   * The force each contact pair passes to each of its two bodies, as CalculiX printed it (CF):
   * the slave's, and the opposite on the master. Spec 05 §7: every body balances with it.
   */
  readonly contactForces: readonly { readonly body: number; readonly force: PointForce }[]
  /** Each mesh body in words, for the message. */
  readonly names: readonly string[]
}

/** Per body, its residual: the larger of force and moment, as a fraction of its forces. */
const bodyResiduals = (input: BalanceInput): number[] => {
  const { mesh, bodyCount, integrationStress, nodalLoads, nodalReactions, tieNodes } = input
  const elementBody = mesh.bodies.elementBody
  // Nodes shared by two bodies' elements are joint nodes too.
  const owner = new Map<number, number>()
  const shared = new Set<number>()
  for (let e = 0; e < elementBody.length; e++)
    for (let j = 0; j < NODES; j++) {
      const n = mesh.elements[NODES * e + j] ?? 0
      const b = elementBody[e] ?? 0
      const was = owner.get(n)
      if (was === undefined) owner.set(n, b)
      else if (was !== b) shared.add(n)
    }
  const at = (n: number): Vec3 => [
    mesh.nodes[3 * n] ?? 0,
    mesh.nodes[3 * n + 1] ?? 0,
    mesh.nodes[3 * n + 2] ?? 0,
  ]
  const total = [...nodalLoads.values(), ...nodalReactions.values()].reduce(
    (sum, f) => sum + Math.hypot(f[0], f[1], f[2]),
    0,
  )
  const floor = PASS * total
  return Array.from({ length: bodyCount }, (_, body) => {
    const own = internalForces(mesh, integrationStress, (e) => elementBody[e] === body)
    const applied: PointForce[] = []
    const reactions: PointForce[] = []
    const bodyNodes: number[] = []
    for (const [n, force] of own) {
      bodyNodes.push(n)
      if (shared.has(n) || tieNodes.has(n)) {
        // A joint node: what acts on this body there is what its own elements need.
        applied.push({ at: at(n), force })
        continue
      }
      const load = nodalLoads.get(n)
      const reaction = nodalReactions.get(n)
      if (load !== undefined) applied.push({ at: at(n), force: load })
      if (reaction !== undefined) reactions.push({ at: at(n), force: reaction })
    }
    for (const c of input.contactForces) if (c.body === body) applied.push(c.force)
    const coordinates = new Float64Array(bodyNodes.flatMap(at))
    const residual = balance(coordinates, applied, reactions)
    // A body that carries next to nothing (an opened contact, a free part with no load) is judged
    // against a floor of 0.1% of the whole model's forces, not against its own round-off.
    const scale = forceScale(applied, reactions)
    const floored = scale >= floor ? 1 : scale / floor
    return Math.max(residual.force, residual.moment) * floored
  })
}

/** The bodyBalance check, from each body's residual; null on a part of one body. */
export const bodyBalanceCheck = (input: BalanceInput): Check | null => {
  if (input.bodyCount < 2) return null
  const residuals = bodyResiduals(input)
  const worst = Math.max(...residuals)
  const status = worst <= PASS ? "pass" : worst <= WARN ? "warn" : "fail"
  if (status === "pass")
    return {
      id: "bodyBalance",
      status,
      message: `Each body balances within ${formatPercent(worst * 100)} (limit 0.1%): its loads, supports and the forces across its joints.`,
      value: worst * 100,
    }
  const out = residuals
    .map((r, b) => ({ r, name: input.names[b] ?? "a body" }))
    .filter(({ r }) => r > PASS)
    .toSorted((a, b) => b.r - a.r)
    .map(({ r, name }) => `${name} by ${formatPercent(r * 100)}`)
  return {
    id: "bodyBalance",
    status,
    message: `Out of balance: ${out.join(", ")} (limit 0.1%). The forces across its joints do not match its loads and supports, so its stresses cannot be trusted.`,
    value: worst * 100,
  }
}
