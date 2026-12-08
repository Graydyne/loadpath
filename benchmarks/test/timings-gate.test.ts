import { describe, expect, it } from "vitest"
import { judge, quietRefusal } from "../src/timings-gate.ts"
import type { Measurement, Stages, TimingRow, TimingsRecord } from "../src/timings.ts"

const STAGES: Stages = {
  importMs: 100,
  meshMs: 8_000,
  deckWriteMs: 200,
  ccxMs: 20_000,
  readMs: 900,
  otherSolveMs: 300,
  resolveMs: 14_000,
  summaryMs: 2_500,
  totalMs: 46_000,
}

const measurement = (stages: Stages, answer: Partial<Measurement["answer"]> = {}): Measurement => ({
  load: { start: 0.5, peak: 1.5, swappedMb: 0 },
  nodes: 304_538,
  elements: 198_397,
  solver: "pastix",
  stages,
  resolve: null,
  answer: { verdict: "pass", peakMpa: 180, trusted: true, equilibriumPct: 0.002, ...answer },
  longestStallMs: 3_000,
})

const row = (stages: Stages, answer: Partial<Measurement["answer"]> = {}): TimingRow => ({
  build: "pastix",
  target: 200_000,
  meshSize: "0.75 mm",
  measurements: [measurement(stages, answer)],
  failures: [],
  median: stages,
})

const record = (rows: TimingRow[], noisy = false): TimingsRecord => ({
  generatedAt: "2026-12-07T00:00:00Z",
  git: "abc1234",
  machine: { platform: "darwin-arm64", cpu: "Apple M5 Pro", cores: 18, topCores: 6, memoryGb: 24 },
  part: "examples/l-bracket.step",
  noisy,
  rows,
})

const accepted = record([row(STAGES)])
const failuresOf = (current: TimingsRecord, before: TimingsRecord | null = accepted) => {
  const result = judge(current, before)
  if (result.kind === "refused") throw new Error(result.reason)
  return result.failures
}

describe("the speed gate", () => {
  it("passes a run within budget that matches the accepted one", () => {
    expect(failuresOf(record([row(STAGES)]))).toEqual([])
    expect(failuresOf(record([row(STAGES)]), null)).toEqual([])
  })

  it("fails a stage more than 20 % over its line, even when the total is in budget", () => {
    const slowSummary = { ...STAGES, summaryMs: 3_700, totalMs: 47_200 }
    expect(failuresOf(record([row(slowSummary)]))).toEqual([
      "pastix: summary and checks takes 3.7 s, over its 3.0 s line by more than 20 %",
    ])
    expect(failuresOf(record([row({ ...STAGES, summaryMs: 3_500 })]))).toEqual([])
  })

  it("fails a total over the budget", () => {
    const failures = failuresOf(record([row({ ...STAGES, totalMs: 61_000 })]), null)
    expect(failures).toEqual(["pastix: the total is 61.0 s, over its budget of 60.0 s"])
  })

  it("fails a total that grew more than 10 % against the accepted run", () => {
    expect(failuresOf(record([row({ ...STAGES, totalMs: 51_000 })]))).toEqual([
      "pastix: the total grew from 46.0 s to 51.0 s (more than 10 %)",
    ])
  })

  it("fails a faster run whose answer changed", () => {
    const faster = { ...STAGES, ccxMs: 10_000, totalMs: 36_000 }
    expect(failuresOf(record([row(faster, { peakMpa: 182.5 })]))).toEqual([
      "pastix: the trusted peak moved from 180.0 to 182.5 MPa (more than 1 %)",
    ])
    expect(failuresOf(record([row(faster, { verdict: "fail" })]))).toEqual([
      "pastix: the verdict is now fail, was pass",
    ])
    expect(failuresOf(record([row(faster, { equilibriumPct: 0.05 })]))).toEqual([
      "pastix: the equilibrium residual is 0.050 %, over 0.010 %",
    ])
  })

  it("holds a build without PaStiX to its own, looser budget", () => {
    const spooles = {
      ...row({ ...STAGES, ccxMs: 44_000, totalMs: 80_000 }),
      build: "spooles" as const,
    }
    expect(failuresOf(record([spooles]), null)).toEqual([])
  })

  it("refuses to judge a noisy record", () => {
    expect(judge(record([row(STAGES)], true), accepted)).toEqual({
      kind: "refused",
      reason:
        "the record is noisy (measured on a busy or swapping machine with --force); measure again on a quiet one",
    })
  })
})

describe("the quiet machine", () => {
  it("refuses a load above 2 or a machine that is swapping", () => {
    expect(quietRefusal({ load: 1.9, swappingMb: 0 })).toBeNull()
    expect(quietRefusal({ load: 1.9, swappingMb: null })).toBeNull()
    expect(quietRefusal({ load: 4.6, swappingMb: 0 })).toBe(
      "the 1-minute load average is 4.6 (a measurement needs 2 or less)",
    )
    expect(quietRefusal({ load: 1, swappingMb: 300 })).toBe(
      "the machine swapped out 300 MB in 10 s (a measurement needs 10 MB or less)",
    )
  })
})
