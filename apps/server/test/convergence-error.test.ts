import { describe, expect, it } from "vitest"
import { convergenceCheck } from "../src/pipeline/summary.ts"

/*
 * The convergence check names where the error estimate is largest, as a relative indicator (never
 * a percentage of a stress), and says how much averaging lowers the peak.
 */

const base = {
  reported: {
    at: [0, 0, 0],
    region: "the edge of the hole",
    localSize: 2,
    quantity: "safetyFactor",
    before: 3,
    after: 3.09,
    refined: true,
  },
  unconverged: [],
  hotSpots: 1,
} as const

describe("the convergence check with the error estimate", () => {
  it("names the region with the largest estimated error, as a ratio", () => {
    const check = convergenceCheck({
      ...base,
      largestError: { region: "the edge of the hole", value: 0.214 },
      averaging: null,
    })
    expect(check.status).toBe("pass")
    expect(check.message).toContain("the edge of the hole")
    expect(check.message).toContain("0.21")
    expect(check.message).not.toMatch(/0\.21\d*\s*%|21(\.\d+)?\s*%/)
  })

  it("says how far element values rise above the averaged peak", () => {
    const check = convergenceCheck({
      ...base,
      largestError: null,
      averaging: { averaged: 100, element: 112 },
    })
    expect(check.message).toMatch(/112 MPa/)
    expect(check.message).toMatch(/12%/)
  })

  it("names the region even when no hot spot needed a re-solve", () => {
    const check = convergenceCheck({
      reported: null,
      unconverged: [],
      hotSpots: 0,
      largestError: { region: "the inside corner", value: 0.05 },
      averaging: null,
    })
    expect(check.message).toContain("the inside corner")
  })
})
