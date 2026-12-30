import { describe, expect, it } from "vitest"
import { type Millimetres, type StaticSummary, materialLibrary } from "@loadpath/contracts"
import { buildReport } from "@loadpath/report"
import { verdictOf } from "@loadpath/study"
import { input, snapshot, summary } from "../../../packages/report/test/fixture"
import { verdictView } from "../src/lib/verdict"

// A safety factor of 12.5 once read "12.5" in the headline and "13" in the card's numbers and the
// exported report: three surfaces, three formatters. Every surface that prints a value must print
// the same string for it.

const VALUES = [1.36, 9.999, 12.5, 150, 0.0001, -0.0012, 999_999, 1e6]

const MATERIAL = materialLibrary["al-6061-t6"]

/** The number after `label` in a sentence: "safety factor 12.5 against …" → "12.5". */
const after = (label: string, text: string): string =>
  new RegExp(`${label} (\\S+?)(?=,\\s|\\.?\\s|\\.?$)`, "i").exec(text)?.[1] ??
  `(no ${label} in "${text}")`

const reportText = (s: StaticSummary) =>
  buildReport(input({ snapshot, summary: s }))
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

const withPeaks = (
  sf: number,
  disp: number,
  maxDisplacement: StaticSummary["limits"]["maxDisplacement"],
): StaticSummary => ({
  ...summary,
  limits: { ...summary.limits, maxDisplacement },
  verdict: { ...summary.verdict, outcome: "holds", pass: true },
  peaks: {
    ...summary.peaks,
    safetyFactor: { ...summary.peaks.safetyFactor, min: sf, target: null },
    displacement: { ...summary.peaks.displacement, value: disp },
  },
})

describe.each(VALUES)("the value %d", (v) => {
  it("reads the same as a safety factor in the headline, the card and the report", () => {
    const headline = verdictOf({
      criteria: { targetSafetyFactor: 2, maxDisplacement: null },
      minSf: v,
      displacement: 0.1,
      peakVonMises: 50,
      motion: { kind: "large" },
      material: MATERIAL,
    }).headline
    const s = withPeaks(v, 0.1, { value: 1, text: "1 mm" })
    const facts = verdictView(s).facts.join(" ")
    const report = reportText(s)
    const shown = after("safety factor", headline)
    expect(after("safety factor", facts)).toBe(shown)
    expect(after("Minimum factor of safety", report)).toBe(shown)
  })

  it("reads the same as a displacement in the headline, the card and the report", () => {
    const headline = verdictOf({
      criteria: {
        targetSafetyFactor: null,
        maxDisplacement: { value: 1e9 as Millimetres, text: "huge" },
      },
      minSf: 3,
      displacement: v,
      peakVonMises: 50,
      motion: { kind: "large" },
      material: MATERIAL,
    }).headline
    const s = withPeaks(3, v, null)
    const facts = verdictView(s).facts.join(" ")
    const report = reportText(s)
    const shown = after("displacement", headline)
    expect(after("displacement", facts)).toBe(shown)
    expect(after("Maximum displacement", report)).toBe(shown)
  })
})
