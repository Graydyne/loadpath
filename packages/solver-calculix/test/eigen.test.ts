/**
 * The eigenvalue steps against closed forms, with real Gmsh meshes and real CalculiX runs, on the
 * 100 x 10 x 10 steel bar of examples/cantilever.step (along X, root at x = 0).
 */
import { describe, expect, it } from "vitest"
import { solveBuckle, solveFrequency } from "../src/eigen.ts"
import {
  elementFacesOf,
  failureOf,
  meshPart,
  nodesOf,
  planeWithNormal,
  relativeError,
  runLive,
} from "./fixtures.ts"

const steel = { E: 210_000, nu: 0.3, density: 7.85e-9 }
const L = 100
const I = 10 ** 4 / 12
const A = 100

describe("natural frequencies", () => {
  it("finds the cantilever's first bending pair within 2% of Euler-Bernoulli", async () => {
    const part = await meshPart("cantilever", 4)
    const root = part.face(planeWithNormal([-1, 0, 0]))
    const result = await runLive(
      solveFrequency({
        mesh: part.mesh,
        materials: { all: steel },
        supports: [{ kind: "fixed", nodes: nodesOf(part, root) }],
        workDir: part.workDir,
        modes: 4,
        range: null,
      }),
    )
    // Blevins, Formulas for Natural Frequency and Mode Shape, Table 8-1: λ1 = 1.87510.
    const f1 =
      (1.8751 ** 2 / (2 * Math.PI)) * Math.sqrt((steel.E * I) / (steel.density * A * L ** 4))
    expect(result.free).toEqual([])
    expect(result.modes).toHaveLength(4)
    const [m1, m2] = result.modes
    expect(relativeError(m1?.frequency ?? 0, f1)).toBeLessThan(0.02)
    // A square section bends the same both ways: modes 1 and 2 are a pair.
    expect(Math.abs((m2?.frequency ?? 0) / (m1?.frequency ?? 1) - 1)).toBeLessThan(0.005)
    // Each shape is scaled so its largest displacement is 1.
    let largest = 0
    const shape = m1?.shape ?? new Float64Array()
    for (let i = 0; i < shape.length; i += 3)
      largest = Math.max(largest, Math.hypot(shape[i] ?? 0, shape[i + 1] ?? 0, shape[i + 2] ?? 0))
    expect(largest).toBeCloseTo(1, 12)
    // The two bending modes move the mass sideways only, about 61% of it (Blevins: 0.613).
    const fraction = (m1?.effectiveMass[1] ?? 0) + (m1?.effectiveMass[2] ?? 0)
    expect(fraction / result.totalMass[1]).toBeGreaterThan(0.55)
    expect((m1?.effectiveMass[0] ?? 1) / result.totalMass[0]).toBeLessThan(1e-6)
  })

  it("asks for six more modes on a free part and finds them near 0 Hz", async () => {
    const part = await meshPart("cantilever", 5)
    const result = await runLive(
      solveFrequency({
        mesh: part.mesh,
        materials: { all: steel },
        supports: [],
        workDir: part.workDir,
        modes: 2,
        range: null,
      }),
    )
    expect(result.free).toHaveLength(6)
    expect(result.modes).toHaveLength(8)
    // Free-free beam: λ1 = 4.73004 (Blevins, Table 8-1).
    const f1free =
      (4.73004 ** 2 / (2 * Math.PI)) * Math.sqrt((steel.E * I) / (steel.density * A * L ** 4))
    for (const m of result.modes.slice(0, 6)) expect(m.frequency).toBeLessThan(1)
    // L/h = 10: shear and rotary inertia lower it by about 3% (a short beam), hence 5%.
    expect(relativeError(result.modes[6]?.frequency ?? 0, f1free)).toBeLessThan(0.05)
    // K − σM of a free part is nearly singular: only the double-precision factor solves it.
    expect(result.solver).toBe("spooles")
  })

  it("refuses a material without density", async () => {
    const part = await meshPart("cantilever", 10)
    const failure = await failureOf(
      solveFrequency({
        mesh: part.mesh,
        materials: { all: { ...steel, density: 0 } },
        supports: [],
        workDir: part.workDir,
        modes: 2,
        range: null,
      }),
    )
    expect(failure.code).toBe("BadRequest")
  })
})

describe("linear buckling", () => {
  it("finds the fixed-free column's Euler load within 2%", async () => {
    const part = await meshPart("cantilever", 4)
    const root = part.face(planeWithNormal([-1, 0, 0]))
    const tip = part.face(planeWithNormal([1, 0, 0]))
    const P = 1000
    const result = await runLive(
      solveBuckle({
        mesh: part.mesh,
        materials: { all: steel },
        supports: [{ kind: "fixed", nodes: nodesOf(part, root) }],
        loads: [{ kind: "faceForce", faces: elementFacesOf(part, tip), total: [-P, 0, 0] }],
        workDir: part.workDir,
        modes: 2,
      }),
    )
    // Timoshenko and Gere, Theory of Elastic Stability, §2.1: P = π²EI/(KL)², K = 2.
    const critical = (Math.PI ** 2 * steel.E * I) / (2 * L) ** 2
    expect(result.factors).toHaveLength(2)
    expect(relativeError((result.factors[0]?.factor ?? 0) * P, critical)).toBeLessThan(0.02)
  })

  it("gives negative factors when the load pulls", async () => {
    const part = await meshPart("cantilever", 5)
    const root = part.face(planeWithNormal([-1, 0, 0]))
    const tip = part.face(planeWithNormal([1, 0, 0]))
    const result = await runLive(
      solveBuckle({
        mesh: part.mesh,
        materials: { all: steel },
        supports: [{ kind: "fixed", nodes: nodesOf(part, root) }],
        loads: [{ kind: "faceForce", faces: elementFacesOf(part, tip), total: [1000, 0, 0] }],
        workDir: part.workDir,
        modes: 2,
      }),
    )
    expect(result.factors.every((f) => f.factor < 0)).toBe(true)
  })

  it("refuses a part its supports do not hold", async () => {
    const part = await meshPart("cantilever", 10)
    const tip = part.face(planeWithNormal([1, 0, 0]))
    const failure = await failureOf(
      solveBuckle({
        mesh: part.mesh,
        materials: { all: steel },
        supports: [],
        loads: [{ kind: "faceForce", faces: elementFacesOf(part, tip), total: [-1, 0, 0] }],
        workDir: part.workDir,
        modes: 2,
      }),
    )
    expect(failure.code).toBe("RigidBodyMotion")
  })
})
