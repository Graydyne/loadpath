import { describe, expect, it } from "vitest"
import { timeLeft } from "../src/lib/run-progress"

describe("timeLeft", () => {
  it("extrapolates from the elapsed time and percent", () => {
    expect(timeLeft(0, 20_000, 25)).toBe("1:00 left")
  })

  // It shares a 216px row with the stage word, which must never truncate: keep it short.
  it("writes the estimate as a clock, seconds alone under a minute", () => {
    expect(timeLeft(0, 30_000, 50)).toBe("30 s left")
    expect(timeLeft(0, 30_000, 29.4)).toBe("1:12 left")
    expect(timeLeft(0, 600_000, 10)).toBe("1:30:00 left")
  })

  it.each([
    ["before the run reports", null, 10_000, 50],
    ["under 5% done", 0, 10_000, 4],
    ["in the first 3 s", 0, 2_000, 50],
    ["once done", 0, 10_000, 100],
    // Audit #19: "0 s left · 95%" said nothing the percent did not.
    ["with under a second to go", 0, 9_500, 95],
  ] as const)("says nothing %s", (_l, start, now, pct) => {
    expect(timeLeft(start, now, pct)).toBeNull()
  })
})
