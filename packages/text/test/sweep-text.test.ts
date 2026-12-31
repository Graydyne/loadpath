import {
  makeItemId,
  type ResultMetrics,
  type SweepBasis,
  type SweepResult,
} from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { formatSweep, verdictWord } from "../src/index.ts"

describe("verdictWord", () => {
  it("is the one word for a verdict on every surface", () => {
    expect(verdictWord("refused", true)).toBe("REFUSED")
    expect(verdictWord("ok", true)).toBe("PASS")
    expect(verdictWord("warning", false)).toBe("FAIL")
    expect(verdictWord("ok", null)).toBe("NO PASS/FAIL")
  })
})

const metrics = (over: Partial<ResultMetrics>): ResultMetrics => ({
  status: "ok",
  badge: "green",
  pass: true,
  minSafetyFactor: 2.5,
  peakVonMises: 110,
  maxDisplacement: 0.04,
  singularities: 0,
  unreliable: null,
  ...over,
})

describe("formatSweep", () => {
  it("reads each row's metrics and shows an untrusted peak as n/a", () => {
    const sweep: SweepResult = {
      parameter: { item: makeItemId("load", 1), field: "value" },
      limit: 20,
      rows: [
        {
          value: "500 N",
          ok: true,
          metrics: metrics({}),
          headline: "Holds.",
          basis: { kind: "solved" },
        },
        {
          value: "900 N",
          ok: true,
          metrics: metrics({ status: "warning", badge: "amber", pass: false, peakVonMises: null }),
          headline: "Fails.",
          basis: { kind: "solved" },
        },
        {
          value: "2000 N",
          ok: false,
          error: {
            code: "SolverFailed",
            message: "Diverged.",
            fix: "Check supports.",
            retry: "after-fix",
          },
        },
      ],
    }
    const lines = formatSweep(sweep).split("\n")
    expect(lines[0]).toContain("3 runs, 1 failed")
    expect(lines[2]).toMatch(/^500 N\s+PASS\s+green\s+2\.50\s+110\s/)
    expect(lines[3]).toMatch(/^900 N\s+FAIL\s+amber\s+2\.50\s+n\/a\s/)
    expect(lines[4]).toContain("ERROR")
    expect(lines[4]).toContain("SolverFailed: Diverged.")
  })
})

const row = (value: string, basis: SweepBasis) =>
  ({ value, ok: true, metrics: metrics({}), headline: "Holds.", basis }) as const

// A linear load sweep scales one run instead of solving each value: the reply says which.
describe("a sweep that scaled or reused runs", () => {
  it("names the values it did not solve and how it made them", () => {
    const sweep: SweepResult = {
      parameter: { item: makeItemId("load", 1), field: "value" },
      limit: 20,
      rows: [
        row("100 N", { kind: "reused" }),
        row("200 N", { kind: "scaled", from: "100 N", factor: 2 }),
        row("1 kN", { kind: "scaled", from: "100 N", factor: 10 }),
      ],
    }
    const text = formatSweep(sweep)
    expect(text).toContain("100 N is the study's up-to-date run, not solved again.")
    expect(text).toContain(
      "200 N and 1 kN are the 100 N run scaled (the study is linear static with one load, so every stress and displacement is proportional to it), not solved.",
    )
    expect(text.split("\n")[0]).toContain("3 runs")
  })
})
