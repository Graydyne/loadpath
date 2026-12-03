import { describe, expect, it } from "vitest"
import type { Megapascals, Millimetres, ResultSummary } from "@loadpath/contracts"
import { buildReport } from "@loadpath/report"
import { verdictOf } from "@loadpath/study"
import { input, snapshot, summary } from "../../../packages/report/test/fixture"
import { verdictView } from "../src/lib/verdict"

// A safety factor of 12.5 once read "12.5" in the headline and "13" in the figures row and the
// exported report: three surfaces, three formatters. Every surface that prints a value must print
// the same string for it.

const VALUES = [1.36, 9.999, 12.5, 150, 0.0001, -0.0012, 999_999, 1e6]

const MATERIAL = { name: "Aluminium 6061-T6", yield: 276 as Megapascals }

/** The number after `label` in a sentence: "safety factor 12.5 against …" → "12.5". */
const after = (label: string, text: string): string =>
  new RegExp(`${label} (\\S+?)(?=,\\s|\\.?\\s|\\.?$)`).exec(text)?.[1] ??
  `(no ${label} in "${text}")`

const reportText = (s: ResultSummary, limit: number | null) =>
  buildReport(
    input({
      snapshot: { ...snapshot, settings: { ...snapshot.settings, maxDisplacement: limit } },
      summary: s,
    }),
  )
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

const withPeaks = (sf: number, disp: number): ResultSummary => ({
  ...summary,
  verdict: { ...summary.verdict, outcome: "holds", pass: true },
  peaks: {
    ...summary.peaks,
    safetyFactor: { ...summary.peaks.safetyFactor, min: sf, target: null },
    displacement: { ...summary.peaks.displacement, value: disp },
  },
})

describe.each(VALUES)("the value %d", (v) => {
  it("reads the same as a safety factor in the headline, the figures and the report", () => {
    const headline = verdictOf({
      criteria: { targetSafetyFactor: 2, maxDisplacement: null },
      minSf: v,
      displacement: 0.1,
      peakVonMises: 50,
      material: MATERIAL,
    }).headline
    // A displacement limit and no target: the headline names the displacement, so the figures
    // row carries the safety factor.
    const s = withPeaks(v, 0.1)
    const figures = verdictView(s, { maxDisplacement: { value: 1, text: "1 mm" } }, 276).figures
    const report = reportText(s, 1)
    const shown = after("safety factor", headline)
    expect(after("safety factor", figures.join(", "))).toBe(shown)
    expect(after("Minimum factor of safety", report)).toBe(shown)
  })

  it("reads the same as a displacement in the headline, the figures and the report", () => {
    const headline = verdictOf({
      criteria: {
        targetSafetyFactor: null,
        maxDisplacement: { value: 1e9 as Millimetres, text: "huge" },
      },
      minSf: 3,
      displacement: v,
      peakVonMises: 50,
      material: MATERIAL,
    }).headline
    const s = withPeaks(3, v)
    const figures = verdictView(s, { maxDisplacement: null }, 276).figures
    const report = reportText(s, null)
    const shown = after("displacement", headline)
    expect(after("displacement", figures.join(", "))).toBe(shown)
    expect(after("Maximum displacement", report)).toBe(shown)
  })
})
