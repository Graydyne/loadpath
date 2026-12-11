/**
 * The numbers the singularity check depends on: the same input gives the same answer, both
 * solvers agree, and halving the mesh at a sharp inside corner really halves it there, so the
 * peak keeps growing. The L bracket's base is fixed and the top of the upright pushed sideways
 * (M = 500 N × 25 mm at the inside corner y = 5, z = 5).
 */
import { describe, expect, it } from "vitest"
import { solveLinearStatic, type LinearSolver, type SolveResult } from "../src/index.ts"
import {
  coord,
  elementFacesOf,
  meshPart,
  near,
  nodesOf,
  planeWithNormal,
  type Part,
  runLive,
} from "./fixtures.ts"

const aluminium = { E: 68_900, nu: 0.33, density: 2.7e-9 }
const GLOBAL = 2

const bracket = (refine: boolean) =>
  meshPart("l-bracket", GLOBAL, (index) => {
    if (!refine) return []
    const corner = index.faces.filter(
      (f) =>
        (planeWithNormal([0, 0, 1])(f) && near(f.centroid[2], 5)) ||
        (planeWithNormal([0, 1, 0])(f) && near(f.centroid[1], 5)),
    )
    return [{ faces: corner.map((f) => f.id), size: GLOBAL / 2 }]
  })

const solve = (part: Part, solver: LinearSolver) => {
  const bottom = part.face(planeWithNormal([0, 0, -1]))
  const top = part.face((f) => planeWithNormal([0, 0, 1])(f) && near(f.centroid[2], 30))
  return runLive(
    solveLinearStatic({
      mesh: part.mesh,
      materials: { all: aluminium },
      supports: [{ kind: "fixed", nodes: nodesOf(part, bottom) }],
      ties: [],
      contacts: [],
      connectors: [],
      loads: [{ kind: "faceForce", faces: elementFacesOf(part, top), total: [0, 500, 0] }],
      workDir: part.workDir,
      solver,
    }),
  )
}

const relative = (a: number, b: number) => Math.abs(a - b) / b
const max = (xs: Float64Array) => xs.reduce((m, x) => Math.max(m, x), 0)

/** Peak von Mises within 2 mm of the inside corner line. */
const cornerPeak = (part: Part, result: SolveResult) => {
  let peak = 0
  for (let i = 0; i < result.vonMises.length; i++) {
    const [, y, z] = coord(part.mesh, i)
    if (Math.hypot(y - 5, z - 5) <= 2) peak = Math.max(peak, result.vonMises[i] ?? 0)
  }
  return peak
}

/** Mean edge length of the elements with a corner node on the inside corner line. */
const cornerEdgeLength = (part: Part) => {
  const { nodes, elements } = part.mesh
  const onLine = (n: number) =>
    near(nodes[3 * n + 1] ?? NaN, 5, 1e-6) && near(nodes[3 * n + 2] ?? NaN, 5, 1e-6)
  const pairs = [
    [0, 1],
    [1, 2],
    [2, 0],
    [0, 3],
    [1, 3],
    [2, 3],
  ] as const
  let sum = 0
  let count = 0
  for (let e = 0; e < elements.length / 10; e++) {
    const corners = [0, 1, 2, 3].map((k) => elements[10 * e + k] ?? 0)
    if (!corners.some(onLine)) continue
    for (const [a, b] of pairs) {
      const p = coord(part.mesh, corners[a] ?? 0)
      const q = coord(part.mesh, corners[b] ?? 0)
      sum += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
      count++
    }
  }
  return sum / count
}

describe("L bracket pushed sideways, base fixed (the singularity check's own scenario)", () => {
  it("gives identical meshes and identical numbers for the same input", async () => {
    const [a, b] = await Promise.all([bracket(false), bracket(false)])
    expect(b.mesh.elements).toEqual(a.mesh.elements)
    expect(b.mesh.nodes).toEqual(a.mesh.nodes)
    const [ra, rb] = await Promise.all([solve(a, "spooles"), solve(b, "spooles")])
    expect(max(rb.vonMises)).toBe(max(ra.vonMises))
    expect(cornerPeak(b, rb)).toBe(cornerPeak(a, ra))
    // Threaded SPOOLES sums in a varying order, so reactions agree to round-off, not bit for bit.
    rb.reactions.flat().forEach((r, i) => expect(r).toBeCloseTo(ra.reactions.flat()[i] ?? NaN, 6))
  })

  it("agrees between SPOOLES and the iterative solver within 0.5% on peak stress", async () => {
    const part = await bracket(false)
    const [direct, iterative] = await Promise.all([
      solve(part, "spooles"),
      solve(part, "iterative-scaling"),
    ])
    expect(relative(max(iterative.vonMises), max(direct.vonMises))).toBeLessThan(0.005)
    expect(relative(cornerPeak(part, iterative), cornerPeak(part, direct))).toBeLessThan(0.005)
  })

  it("halves the elements at the inside corner when the refinement asks for half the size", async () => {
    const [coarse, fine] = await Promise.all([bracket(false), bracket(true)])
    const before = cornerEdgeLength(coarse)
    const after = cornerEdgeLength(fine)
    process.stdout.write(
      `[repeatability] corner edge length ${before.toFixed(3)} -> ${after.toFixed(3)} mm\n`,
    )
    // Delaunay: 2.73 -> 1.28 mm (0.47). HXT ignored the size field by 10-15% (2.65 -> 1.41 mm,
    // 0.53), which understated the corner's growth and hid the singularity.
    expect(after / before).toBeLessThan(0.5)
    expect(after).toBeLessThan(1.35 * (GLOBAL / 2))
  })

  it("shows the sharp inside corner's peak growing by more than 20% when the mesh there is halved", async () => {
    const [coarse, fine] = await Promise.all([bracket(false), bracket(true)])
    const [rc, rf] = await Promise.all([solve(coarse, "spooles"), solve(fine, "spooles")])
    const growth = cornerPeak(fine, rf) / cornerPeak(coarse, rc) - 1
    process.stdout.write(`[repeatability] corner peak growth ${(100 * growth).toFixed(1)}%\n`)
    expect(growth).toBeGreaterThan(0.2)
  })
})
