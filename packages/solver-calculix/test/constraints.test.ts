/**
 * The rigid-body check and the constraint rows it reads, on point sets with no real elements:
 * everything here is geometry of supports, so a solve would add nothing.
 */
import { describe, expect, it } from "vitest"
import { freeRigidMotions } from "../src/constraints.ts"
import type { SolverMesh, Support, Vec3 } from "../src/index.ts"
import { compiledConstraints } from "./compile.ts"

/** One body holding `points`: every 10-node "element" starts at node 0, so all are connected. */
const body = (points: readonly Vec3[]): SolverMesh => {
  const elements: number[] = []
  for (let i = 1; i < points.length; i += 9) {
    elements.push(0)
    for (const x of Array.from({ length: 9 }, (_, k) => Math.min(i + k, points.length - 1)))
      elements.push(x)
  }
  return { nodes: Float64Array.from(points.flat()), elements: Uint32Array.from(elements) }
}

const freeOf = (points: readonly Vec3[], supports: readonly Support[]) => {
  const mesh = body(points)
  return freeRigidMotions(mesh, compiledConstraints(mesh, supports))
}

/** Deterministic pseudo-random numbers (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/**
 * A plate 200 x 200 x 3 with a hole of radius 1.5 along X through (·, 100, 1.5); hole nodes sit
 * at axis-aligned angles, the case where the radial direction is almost exactly along Y or Z.
 */
const plateWithHole = (jitter = 0, seed = 1) => {
  const rnd = random(seed)
  const j = () => (rnd() - 0.5) * 2 * jitter
  const points: Vec3[] = []
  for (const x of [0, 200]) for (const y of [0, 200]) for (const z of [0, 3]) points.push([x, y, z])
  const hole: number[] = []
  for (const x of [100.21, 101.5, 103]) {
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4
      hole.push(points.length)
      points.push([x + j(), 100 + 1.5 * Math.cos(a) + j(), 1.5 + 1.5 * Math.sin(a) + j()])
    }
  }
  return { points, hole }
}
/** `points` with every coordinate moved by up to `eps`. */
const perturb = (points: readonly Vec3[], eps: number, seed: number): Vec3[] => {
  const rnd = random(seed)
  const move = (x: number) => x + (rnd() - 0.5) * 2 * eps
  return points.map((p): Vec3 => [move(p[0]), move(p[1]), move(p[2])])
}
// Off-axis offsets of this size made the old elimination pivot on 1e-7 and write rows of 1e7.
const SKEWS = [0, 1e-9, 2e-7, 1e-5]

const pinX = (nodes: readonly number[]): Support => ({
  kind: "pinned",
  nodes,
  axis: { origin: [0, 100, 1.5], direction: [1, 0, 0] },
})

const randomSupport = (rnd: () => number, count: number): Support => {
  const nodes = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => Math.floor(rnd() * count))
  const axisAligned = (): Vec3 => {
    const v = [0, 0, 0]
    v[Math.floor(rnd() * 3)] = rnd() < 0.5 ? 1 : -1
    return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]
  }
  const direction = (): Vec3 =>
    rnd() < 0.5 ? axisAligned() : [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]
  const pick = rnd()
  if (pick < 0.2) return { kind: "fixed", nodes }
  if (pick < 0.6) return { kind: "sliding", nodes, normal: direction() }
  return {
    kind: "pinned",
    nodes,
    axis: { origin: [rnd() * 10, rnd() * 10, rnd() * 10], direction: direction() },
  }
}

describe("constraint rows and the rigid-body check", () => {
  it("leaves only the rotation about the pin axis free when one hole is pinned", () => {
    const { points, hole } = plateWithHole()
    // The node the benchmark tripped on: radial direction 1.3e-7 off the Z axis.
    points[hole[2] ?? 0] = [100.21, 99.9999998, 3]
    const free = freeOf(points, [pinX(hole)])
    expect(free).toHaveLength(1)
    expect(free[0]?.kind).toBe("rotation")
    expect(Math.abs(free[0]?.direction[0] ?? 0)).toBeCloseTo(1, 9)
    expect(free[0]?.through?.[1]).toBeCloseTo(100, 6)
    expect(free[0]?.through?.[2]).toBeCloseTo(1.5, 6)
  })

  it("writes equations with coefficients of order one, never a huge one", () => {
    const { points, hole } = plateWithHole(2e-7)
    points[hole[2] ?? 0] = [100.21, 99.9999998, 3]
    const { equations, spc } = compiledConstraints(body(points), [pinX(hole)])
    const coefs = equations.flatMap((e) => e.terms.map((t) => Math.abs(t.coef)))
    expect(Math.max(...coefs, 0)).toBeLessThanOrEqual(4)
    // Each node keeps two independent rows: axial plus radial.
    expect(spc.length + equations.length).toBe(2 * hole.length)
  })

  it("never frees a motion by adding a constraint", () => {
    const rnd = random(7)
    for (let trial = 0; trial < 300; trial++) {
      const { points } = plateWithHole(SKEWS[trial % SKEWS.length] ?? 0, trial)
      const supports = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () =>
        randomSupport(rnd, points.length),
      )
      const before = freeOf(points, supports).length
      const after = freeOf(points, [...supports, randomSupport(rnd, points.length)]).length
      expect(after, `trial ${trial}`).toBeLessThanOrEqual(before)
    }
  })

  it("gives the same rank when node coordinates move by 1e-9", () => {
    const rnd = random(11)
    for (let trial = 0; trial < 300; trial++) {
      const exact = plateWithHole(SKEWS[trial % SKEWS.length] ?? 0, trial)
      const moved = { ...exact, points: perturb(exact.points, 1e-9, 1000 + trial) }
      const supports = [
        pinX(exact.hole.filter(() => rnd() < 0.7)),
        ...Array.from({ length: Math.floor(rnd() * 3) }, () =>
          randomSupport(rnd, exact.points.length),
        ),
      ]
      expect(freeOf(moved.points, supports).length, `trial ${trial}`).toBe(
        freeOf(exact.points, supports).length,
      )
    }
  })
})
