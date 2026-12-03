import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { ccxSolvers, chooseSolver, resolveCcx, type LinearSolver } from "../src/index.ts"

const GB = 1024 ** 3
const ALL = new Set<LinearSolver>(["pastix", "spooles", "iterative-scaling"])
const CONDA = new Set<LinearSolver>(["spooles", "iterative-scaling"])

describe("chooseSolver", () => {
  it("prefers PaStiX when the binary has it and its factor fits", () => {
    expect(chooseSolver(310_000, ALL, 16 * GB)).toBe("pastix")
  })

  it("uses SPOOLES on a binary without PaStiX while its factor fits in memory", () => {
    expect(chooseSolver(100_000, CONDA, 16 * GB)).toBe("spooles")
    expect(chooseSolver(300_000, CONDA, 32 * GB)).toBe("spooles")
  })

  it("switches to the low-memory iterative solver when no direct solver fits", () => {
    // ~200k C3D10 elements ≈ 310k nodes: about 12 GB for SPOOLES, too much for a 16 GB laptop.
    expect(chooseSolver(310_000, CONDA, 16 * GB)).toBe("iterative-scaling")
    expect(chooseSolver(3_000_000, ALL, 16 * GB)).toBe("iterative-scaling")
  })
})

describe("ccxSolvers", () => {
  const ccx = resolveCcx()
  it.skipIf(ccx === undefined)("finds the solvers the resolved ccx can run", async () => {
    const solvers = await Effect.runPromise(ccxSolvers(ccx ?? ""))
    expect(solvers.has("spooles")).toBe(true)
    expect(solvers.has("iterative-scaling")).toBe(true)
  })

  it("finds nothing in a binary that does not exist", async () => {
    expect((await Effect.runPromise(ccxSolvers("/nonexistent/ccx"))).size).toBe(0)
  })
})
