import { describe, expect, it } from "vitest"
import { staticSummaryOf } from "../src/study-answer.ts"

describe("reading study.run's answer", () => {
  it("refuses a bare summary, the shape study.run answered before it said what it did", () => {
    expect(staticSummaryOf({ status: "ok", quality: { checks: [] } })).toEqual({
      ok: false,
      failure: expect.stringContaining("study.run answered an unexpected value") as string,
    })
  })
  it("refuses an answer whose summary is not a static analysis", () => {
    expect(staticSummaryOf({ outcome: "solved", summary: { analysis: "modal" } }).ok).toBe(false)
  })
})
