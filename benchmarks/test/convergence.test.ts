import { describe, expect, it } from "vitest"
import type { CheckResult, MeshRun } from "../src/run.ts"
import { convergenceOf } from "../src/suite.ts"

// `bun run bench --convergence` compares each quantity on two meshes. A check along a path reports
// its worst point, and which point is worst changes with the mesh: the thick cylinder's hoop stress
// read 92.9 MPa at r = 75 mm, then 126.1 MPa at r = 60 mm, and was called unconverged by 26 %.

const run = (points: readonly number[], worst: number): MeshRun => {
  const check: CheckResult = {
    id: "hoop-stress-through-wall",
    quantity: "Hoop stress through the wall (MPa)",
    kind: "stress",
    reference: 1,
    computed: points[worst] ?? null,
    error: 0,
    tolerance: 0.05,
    pass: true,
    note: null,
    points,
  }
  return {
    meshSize: "4 mm",
    failure: null,
    status: "ok",
    headline: null,
    equilibrium: null,
    mesh: null,
    checks: [check],
    errorProbe: null,
    tools: null,
    seconds: 1,
  }
}

describe("a check along a path on two meshes", () => {
  it("compares each point with itself, not one mesh's worst point with the other's", () => {
    const rows = convergenceOf([run([166.4, 125.9, 92.9], 2), run([166.6, 126.1, 92.6], 1)])
    expect(rows?.[0]?.change).toBeCloseTo((92.6 - 92.9) / 92.6, 6)
  })

  it("still reports the point that moved, whichever point is worst", () => {
    const rows = convergenceOf([run([100, 50, 20], 0), run([100, 60, 20], 0)])
    expect(rows?.[0]).toMatchObject({ coarse: 50, fine: 60 })
    expect(rows?.[0]?.change).toBeCloseTo(10 / 60, 6)
  })
})
