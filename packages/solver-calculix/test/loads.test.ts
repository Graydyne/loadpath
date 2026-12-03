import { describe, expect, it } from "vitest"
import { compileLoads, type CompiledLoads } from "../src/loads.ts"
import type { SolverMesh, Vec3 } from "../src/index.ts"

// One straight-sided C3D10: corners at the origin and the unit points, midsides at edge midpoints
// in CalculiX order (1-2, 2-3, 3-1, 1-4, 2-4, 3-4).
const corners: Vec3[] = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const edges = [
  [0, 1],
  [1, 2],
  [2, 0],
  [0, 3],
  [1, 3],
  [2, 3],
] as const
const midpoint = (a: Vec3, b: Vec3): Vec3 => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
  (a[2] + b[2]) / 2,
]
const corner = (i: number): Vec3 => corners[i] ?? [NaN, NaN, NaN]
const coordinates: Vec3[] = [...corners, ...edges.map(([a, b]) => midpoint(corner(a), corner(b)))]
const tet: SolverMesh = {
  nodes: Float64Array.from(coordinates.flat()),
  elements: Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
}
const MIDSIDES_OF_F1 = [4, 5, 6]
const CORNERS_OF_F1 = [0, 1, 2]

const compiled = (loads: Parameters<typeof compileLoads>[1], density = 0): CompiledLoads => {
  const result = compileLoads(tet, loads, density)
  if ("problem" in result) throw new Error(`unexpected load problem: ${result.problem.kind}`)
  return result
}
const force = (forces: ReadonlyMap<number, Vec3>, node: number): Vec3 =>
  forces.get(node) ?? [0, 0, 0]

describe("consistent load distribution on quadratic faces", () => {
  it("puts nothing on the corners and a third of a uniform face force on each midside node", () => {
    const { nodalForces, appliedTotal } = compiled([
      { kind: "faceForce", faces: [[0, 1]], total: [0, 0, -3] },
    ])
    for (const n of CORNERS_OF_F1) expect(force(nodalForces, n)[2]).toBeCloseTo(0, 12)
    for (const n of MIDSIDES_OF_F1) expect(force(nodalForces, n)[2]).toBeCloseTo(-1, 12)
    expect(appliedTotal[2]).toBeCloseTo(-3, 12)
  })

  it("pushes a positive pressure into the element (face F1 = 1-2-3, element above it)", () => {
    const { nodalForces, appliedTotal } = compiled([
      { kind: "pressure", faces: [[0, 1]], value: 2 },
    ])
    for (const n of CORNERS_OF_F1) expect(force(nodalForces, n)[2]).toBeCloseTo(0, 12)
    for (const n of MIDSIDES_OF_F1) expect(force(nodalForces, n)[2]).toBeCloseTo(1 / 3, 12)
    // p · area along the inward normal +z: 2 MPa · 0.5 mm².
    expect(appliedTotal).toEqual([0, 0, expect.closeTo(1, 12)])
  })

  it("distributes gravity as -V/20 per corner and V/5 per midside node", () => {
    const rho = 2
    const g: Vec3 = [0, 0, -10]
    const { equivalentNodalForces, gravity, appliedTotal } = compiled(
      [{ kind: "gravity", accel: g }],
      rho,
    )
    const weight = rho * (1 / 6) * -10
    expect(gravity).toEqual(g)
    for (const n of [0, 1, 2, 3]) {
      expect(force(equivalentNodalForces, n)[2]).toBeCloseTo(-weight / 20, 12)
    }
    for (const n of [4, 5, 6, 7, 8, 9]) {
      expect(force(equivalentNodalForces, n)[2]).toBeCloseTo(weight / 5, 12)
    }
    expect(appliedTotal[2]).toBeCloseTo(weight, 12)
  })

  it("reproduces a remote force and its moment exactly", () => {
    const total: Vec3 = [1, 2, 3]
    const point: Vec3 = [5, -2, 4]
    const { nodalForces } = compiled([
      { kind: "remote", faces: [[0, 1]], total, point, moment: [0.5, 0, 0] },
    ])
    let sum: Vec3 = [0, 0, 0]
    let moment: Vec3 = [0, 0, 0]
    for (const [node, f] of nodalForces) {
      const x = coordinates[node] ?? [0, 0, 0]
      sum = [sum[0] + f[0], sum[1] + f[1], sum[2] + f[2]]
      moment = [
        moment[0] + x[1] * f[2] - x[2] * f[1],
        moment[1] + x[2] * f[0] - x[0] * f[2],
        moment[2] + x[0] * f[1] - x[1] * f[0],
      ]
    }
    // Moment about the origin of F at `point`, plus the applied couple.
    const expected: Vec3 = [
      point[1] * total[2] - point[2] * total[1] + 0.5,
      point[2] * total[0] - point[0] * total[2],
      point[0] * total[1] - point[1] * total[0],
    ]
    sum.forEach((c, k) => expect(c).toBeCloseTo(total[k] ?? NaN, 10))
    moment.forEach((c, k) => expect(c).toBeCloseTo(expected[k] ?? NaN, 10))
  })
})
