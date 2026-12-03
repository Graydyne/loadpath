import type { Vec3 } from "@loadpath/contracts"
import {
  type PointForce,
  type SolveResult,
  forceScale,
  relativeResidual,
} from "@loadpath/solver-calculix"
import { describe, expect, it } from "vitest"
import { equilibriumCheck } from "../src/pipeline/summary.ts"

/** A 100 mm cube's corners: centroid at (50, 50, 50), bounding-box diagonal 100·√3 mm. */
const cube = new Float64Array(
  [
    [0, 0, 0],
    [100, 0, 0],
    [0, 100, 0],
    [100, 100, 0],
    [0, 0, 100],
    [100, 0, 100],
    [0, 100, 100],
    [100, 100, 100],
  ].flat(),
)

const sum = (forces: [number, Vec3][]): Vec3 =>
  forces.reduce<Vec3>((s, [, f]) => [s[0] + f[0], s[1] + f[1], s[2] + f[2]], [0, 0, 0])

const solved = (loads: [number, Vec3][], reactions: [number, Vec3][]): SolveResult => {
  return {
    nodalLoads: new Map(loads),
    nodalReactions: new Map(reactions),
    appliedTotal: sum(loads),
    reactions: [sum(reactions)],
  } as Partial<SolveResult> as SolveResult
}

describe("equilibriumCheck", () => {
  it("passes a pure torque whose net applied force is rounding noise", () => {
    // ±1000 N in x at two top corners 100 mm apart in y (a couple about z), held by the opposite
    // couple at the bottom. The net applied force is ~3e-13 N of rounding: dividing the residual
    // by it used to report a 100% error and refuse the result.
    const check = equilibriumCheck(
      solved(
        [
          [4, [1000 + 3e-13, 0, 0]],
          [6, [-1000, 0, 0]],
        ],
        [
          [0, [-1000, 0, 0]],
          [2, [1000, 0, 0]],
        ],
      ),
      cube,
    )
    expect(check.status).toBe("pass")
    expect(check.message).toMatch(/^Reactions balance the applied loads within/)
  })

  it("fails reactions that balance the force but not the moment", () => {
    // The same couple, but the reactions push the other way round: zero net force, net moment
    // 2·1000 N·100 mm about z.
    const check = equilibriumCheck(
      solved(
        [
          [4, [1000, 0, 0]],
          [6, [-1000, 0, 0]],
        ],
        [
          [0, [1000, 0, 0]],
          [2, [-1000, 0, 0]],
        ],
      ),
      cube,
    )
    expect(check.status).toBe("fail")
    expect(check.message).toMatch(/differ by 0% in force and 58% in moment/)
  })

  it("passes a single force carried by one support", () => {
    const check = equilibriumCheck(solved([[7, [0, 0, -500]]], [[3, [0, 0, 500]]]), cube)
    expect(check.status).toBe("pass")
  })

  it("warns about a 1% force imbalance", () => {
    const check = equilibriumCheck(solved([[7, [0, 0, -500]]], [[3, [0, 0, 495]]]), cube)
    expect(check.status).toBe("warn")
    expect(check.value).toBeCloseTo(1, 6)
  })
})

describe("force normalisation", () => {
  const at: Vec3 = [0, 0, 0]
  const forces = (...fs: Vec3[]): PointForce[] => fs.map((force) => ({ at, force }))

  it("sizes a balanced couple by its magnitudes, not its vanishing sum", () => {
    const couple = forces([1000, 0, 0], [-1000, 0, 0])
    const scale = forceScale(couple, [])
    expect(scale).toBe(2000)
    expect(relativeResidual([3e-13, 0, 0], scale)).toBeLessThan(1e-15)
  })

  it("sizes a single force by its magnitude", () => {
    const scale = forceScale(forces([0, 300, -400]), forces([0, -300, 400]))
    expect(scale).toBe(500)
    expect(relativeResidual([0, 0, 5], scale)).toBeCloseTo(0.01, 12)
  })

  it("uses the reactions when they are larger than the applied loads", () => {
    expect(forceScale(forces([0, 0, 1]), forces([0, 0, -10]))).toBe(10)
  })

  it("reports no residual when nothing is loaded", () => {
    const scale = forceScale([], [])
    expect(scale).toBe(0)
    expect(relativeResidual([0, 0, 0], scale)).toBe(0)
  })
})
