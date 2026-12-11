import { describe, expect, it } from "vitest"
import { gradeOf } from "../src/grade.ts"
import { judgeKnownFailure, measuredGrade } from "../src/suite.ts"

/*
 * A known failure is graded on every run by its worst quantity's error in tolerances, and stops
 * matching its case file when it passes or its grade moves (suite.ts).
 */

const run = (errors: readonly (number | null)[], tolerance = 0.05) => ({
  failure: null,
  equilibrium: { status: "pass" as const, value: 0 },
  checks: errors.map((error, i) => ({
    id: `q${i}`,
    quantity: `q${i}`,
    kind: "stress" as const,
    reference: 1,
    computed: error === null ? null : 1 + error,
    error,
    tolerance,
    pass: error !== null && Math.abs(error) <= tolerance,
    note: null,
  })),
})

describe("grades", () => {
  it("count tolerances: within 1 passes, then A to 2, B to 4, C to 10, D beyond", () => {
    expect([0.5, 1, 1.5, 2, 3, 4, 9, 10, 11].map(gradeOf)).toEqual([
      null,
      null,
      "A",
      "A",
      "B",
      "B",
      "C",
      "C",
      "D",
    ])
    expect(gradeOf(null)).toBe("D")
  })

  it("take the worst quantity, and D for a missing value or a failed run", () => {
    expect(measuredGrade(run([0.01, -0.12]), ["off"])).toBe("B")
    expect(measuredGrade(run([0.01, null]), ["no value"])).toBe("D")
    expect(measuredGrade({ ...run([0.01]), failure: { code: "X", message: "m" } }, ["x"])).toBe("D")
    expect(measuredGrade(run([0.01]), [])).toBeNull()
  })

  it("asks no equilibrium of a run whose refusal is its answer (a limit load)", () => {
    const refused = { ...run([0.1286]), equilibrium: { status: "missing" as const, value: null } }
    expect(measuredGrade(refused, ["off"])).toBe("D")
    expect(measuredGrade(refused, ["off"], true)).toBe("B")
  })

  it("counts an exact outcome (tolerance 0) that matched as no error, not as D", () => {
    const limit = run([0.1286]).checks[0]
    const outcome = { ...run([0], 0).checks[0], id: "refused" }
    if (limit === undefined || outcome === undefined) throw new Error("fixture")
    expect(measuredGrade({ ...run([]), checks: [limit, outcome] }, ["off"])).toBe("B")
  })
})

describe("a known failure", () => {
  const declared = { reason: "coarse mesh", grade: "B" as const }

  it("holds while it fails with its declared grade", () => {
    const judged = judgeKnownFailure(declared, "B")
    expect(judged.outcome.holds).toBe(true)
    expect(judged.reasons).toEqual([])
  })

  it("is reported when it passes or its grade moves, either way", () => {
    expect(judgeKnownFailure(declared, null).reasons[0]).toMatch(/now passes/)
    expect(judgeKnownFailure(declared, "C").reasons[0]).toMatch(/from B to C/)
    expect(judgeKnownFailure(declared, "A").outcome.holds).toBe(false)
  })
})
