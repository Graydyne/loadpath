/**
 * Temperatures in a static step against closed forms (Timoshenko and Goodier, Theory of
 * Elasticity, 3rd ed., ch. 13), on the 100 x 10 x 10 bar of examples/cantilever.step.
 */
import { describe, expect, it } from "vitest"
import { solveLinearStatic } from "../src/solve.ts"
import { meshPart, nodesOf, planeWithNormal, runLive } from "./fixtures.ts"

const steel = { E: 200_000, nu: 0.3, density: 7.85e-9, expansion: 12e-6 }

const slides = (
  part: Awaited<ReturnType<typeof meshPart>>,
  normals: readonly [number, number, number][],
) =>
  normals.map((n) => ({
    kind: "sliding" as const,
    nodes: nodesOf(part, part.face(planeWithNormal(n))),
    normal: n,
  }))

/** ∫ (100 − x) dx: the antiderivative of the gradient bar's temperature above 20 °C. */
const integral = (x: number) => 100 * x - (x * x) / 2

const base = (part: Awaited<ReturnType<typeof meshPart>>) => ({
  mesh: part.mesh,
  materials: { all: steel },
  loads: [],
  ties: [],
  contacts: [],
  connectors: [],
  workDir: part.workDir,
})

describe("temperature in a static step", () => {
  it("leaves a statically determinate bar unstressed and grows it α ΔT L", async () => {
    const part = await meshPart("cantilever", 4)
    const result = await runLive(
      solveLinearStatic({
        ...base(part),
        supports: slides(part, [
          [-1, 0, 0],
          [0, -1, 0],
          [0, 0, -1],
        ]),
        temperature: { reference: 20, uniform: 120 },
      }),
    )
    const tip = nodesOf(part, part.face(planeWithNormal([1, 0, 0])))[0] ?? 0
    // δ = α ΔT L = 12e-6 × 100 × 100 = 0.12 mm.
    expect(result.displacement[3 * tip]).toBeCloseTo(0.12, 4)
    expect(Math.max(...result.vonMises)).toBeLessThan(1e-3 * 200_000 * 12e-6 * 100)
  })

  it("puts σ = −E α ΔT into a bar held at both ends (Timoshenko and Goodier, ch. 13)", async () => {
    const part = await meshPart("cantilever", 4)
    const result = await runLive(
      solveLinearStatic({
        ...base(part),
        supports: slides(part, [
          [-1, 0, 0],
          [1, 0, 0],
          [0, -1, 0],
          [0, 0, -1],
        ]),
        temperature: { reference: 20, uniform: 120 },
      }),
    )
    // σx = −200000 × 12e-6 × 100 = −240 MPa, uniform.
    const n = result.stress.length / 6
    for (let i = 0; i < n; i++) expect(result.stress[6 * i]).toBeCloseTo(-240, 0)
  })

  it("takes a temperature per node: a linear gradient in a free bar makes no stress", async () => {
    const part = await meshPart("cantilever", 4)
    const nodal = new Float64Array(part.mesh.nodes.length / 3)
    nodal.forEach((_, i) => (nodal[i] = 120 - (part.mesh.nodes[3 * i] ?? 0)))
    const result = await runLive(
      solveLinearStatic({
        ...base(part),
        supports: slides(part, [
          [-1, 0, 0],
          [0, -1, 0],
          [0, 0, -1],
        ]),
        temperature: { reference: 20, nodal },
      }),
    )
    // A linear field in a free body is compatible, so it makes no stress (Timoshenko and Goodier,
    // ch. 13). The free shape curls the end faces (u_x = −α b (y² + z²) / 2), which the sliding
    // root holds flat: its stress fades within about a width, so it is read from x = 40 on.
    const { nodes } = part.mesh
    const away = [...result.vonMises].filter((_, i) => (nodes[3 * i] ?? 0) >= 40)
    expect(Math.max(...away)).toBeLessThan(0.5)
    // Growth between two nodes on the edge y = z = 0 near x = 50 and x = 100: α ∫ (100 − x) dx.
    const nearest = (x: number) => {
      let best = 0
      for (let i = 0; i < nodes.length / 3; i++) {
        const d = Math.hypot((nodes[3 * i] ?? 0) - x, nodes[3 * i + 1] ?? 0, nodes[3 * i + 2] ?? 0)
        const b = Math.hypot(
          (nodes[3 * best] ?? 0) - x,
          nodes[3 * best + 1] ?? 0,
          nodes[3 * best + 2] ?? 0,
        )
        if (d < b) best = i
      }
      return best
    }
    const [a, b] = [nearest(50), nearest(100)]
    const [xa, xb] = [nodes[3 * a] ?? 0, nodes[3 * b] ?? 0]
    const expected = 12e-6 * (integral(xb) - integral(xa))
    const grow = (result.displacement[3 * b] ?? 0) - (result.displacement[3 * a] ?? 0)
    expect(Math.abs(grow - expected) / expected).toBeLessThan(0.01)
  })
})
