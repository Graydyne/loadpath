import { describe, expect, it } from "vitest"
import { RUN_STAGES, type RunStage, percentOf, progressOf } from "../src/index"

/*
 * Progress has one meaning: `progressOf` places a stage and the fraction within it in the whole
 * job. What the server pipeline and the demo solver report, run alone or inside a sweep, must
 * come out as an overall fraction that never goes back.
 */

/** What apps/server/src/pipeline/run.ts reports during one analysis with a singularity check. */
const SERVER_RUN: readonly (readonly [RunStage, number])[] = [
  ["meshing", 0],
  ["solving", 0],
  ["checking-singularities", 0],
  ["checking-singularities", 0.1],
  ["checking-singularities", 0.5],
  ["post", 0],
  ["post", 1],
]

/** What the demo solver reports: every stage from 0 to 1 in steps. */
const DEMO_RUN = RUN_STAGES.flatMap((stage) =>
  [0, 0.25, 0.5, 0.75, 1].map((w) => [stage, w] as const),
)

const monotonic = (xs: readonly number[]) => xs.every((x, i) => i === 0 || x >= (xs[i - 1] ?? 0))

describe("progressOf", () => {
  it.each([
    ["the server pipeline", SERVER_RUN],
    ["the demo solver", DEMO_RUN],
  ])("never goes back through %s's run", (_, run) => {
    const overall = run.map(([stage, w]) => progressOf(stage, w).overall)
    expect(monotonic(overall)).toBe(true)
    expect(overall.at(-1)).toBe(1)
  })

  it.each([
    ["the server pipeline", SERVER_RUN],
    ["the demo solver", DEMO_RUN],
  ])("never goes back through a 3-value sweep of %s's runs", (_, run) => {
    const shown = [0, 1, 2].flatMap((index) =>
      run.map(([stage, w]) => percentOf(progressOf(stage, w, { index, of: 3 }))),
    )
    expect(monotonic(shown)).toBe(true)
    expect(shown.at(-1)).toBe(100)
  })

  it("keeps the stage and the fraction within it next to the overall fraction", () => {
    expect(progressOf("solving", 0.5)).toEqual({
      stage: "solving",
      withinStage: 0.5,
      overall: 0.49,
    })
  })
})
