import { type ResultSummary, ResultSummarySchema } from "@loadpath/contracts"
import { readyStudy } from "@loadpath/session-core"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { summary as solved } from "../../../packages/report/test/fixture"
import { bracketStudy } from "../../../packages/study/test/helpers"
import { analysisFrom } from "../src/kept-run.ts"
import { staticOf } from "./helpers.ts"

/*
 * A run kept beside its study by a Loadpath that did not judge how far a part moves says nothing
 * about it. Opening it must not repeat a "Holds" that its own displacement contradicts.
 */

const ready = readyStudy(bracketStudy())
if (ready === null) throw new Error("the bracket study is not ready")

/** The summary an older build kept: it held, and its largest displacement was `share` of the part. */
const older = (share: number, over: Partial<typeof solved> = {}): ResultSummary => {
  const { motion: _, ...verdict } = {
    ...solved.verdict,
    outcome: "holds" as const,
    pass: true,
    headline: "Holds: safety factor 3.38 against a target of 2.",
  }
  const peaks = {
    ...solved.peaks,
    displacement: { ...solved.peaks.displacement, value: share * ready.geometry.diagonal },
  }
  return Schema.decodeUnknownSync(ResultSummarySchema)({ ...solved, ...over, peaks, verdict })
}

const opened = (kept: ResultSummary) =>
  staticOf(
    Result.getOrThrow(analysisFrom(ready, kept, { document: { solution: null }, arrays: {} }))
      .summary,
  ).verdict

describe("opening a run kept before motion was judged", () => {
  it("gives no verdict to a part that moved too far", () => {
    expect(opened(older(2.79))).toMatchObject({
      outcome: "unchecked",
      pass: null,
      headline:
        "No verdict: the part moves 279 % of its size, further than a linear analysis can follow.",
    })
  })

  it("keeps the verdict of a part that hardly moved, or whose run followed it", () => {
    expect(opened(older(0.01))).toMatchObject({ outcome: "holds", pass: true })
    const nonlinear = {
      plasticity: false,
      largeDeformation: true,
      reached: 1,
      plasticStrain: null,
      unloaded: null,
      incrementCheck: null,
    }
    expect(opened(older(2.79, { nonlinear }))).toMatchObject({
      outcome: "holds",
      motion: { kind: "large" },
    })
  })
})
