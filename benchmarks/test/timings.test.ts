import { describe, expect, it } from "vitest"
import { SIMJEB, TIMINGS, keepingBlocks, markedBlock, withMarkedBlock } from "../src/report.ts"
import {
  type Mark,
  type SolveTimings,
  type TimingsRecord,
  gapOf,
  longestStallMs,
  medianStages,
  splitResolve,
  splitStages,
  timingsMarkdown,
} from "../src/timings.ts"

const first: SolveTimings = {
  solver: "pastix",
  nodes: 300_000,
  elements: 200_000,
  prepareMs: 400,
  deckWriteMs: 1_000,
  ccxMs: 20_000,
  readMs: 2_000,
  postMs: 300,
}

/** A run with a re-solve: meshing 0–10 s, solving 10–34 s, the check 34–80 s, post 80–82 s. */
const marks: Mark[] = [
  { stage: "meshing", within: 0, atMs: 5 },
  { stage: "solving", within: 0, atMs: 10_000 },
  { stage: "checking-singularities", within: 0, atMs: 34_000 },
  { stage: "checking-singularities", within: 0.1, atMs: 34_500 },
  { stage: "checking-singularities", within: 0.1, atMs: 50_000 },
  { stage: "checking-singularities", within: 0.5, atMs: 55_000 },
  { stage: "post", within: 0, atMs: 80_000 },
]

describe("splitting a study into stages", () => {
  it("adds up to the import plus study.run, the first solve split by its own timings", () => {
    const stages = splitStages(3_000, 82_000, marks, first)
    if (typeof stages === "string") throw new Error(stages)
    expect(stages).toEqual({
      importMs: 3_000,
      meshMs: 10_000,
      deckWriteMs: 1_000,
      ccxMs: 20_000,
      readMs: 2_000,
      otherSolveMs: 1_000,
      resolveMs: 46_000,
      summaryMs: 2_000,
      totalMs: 85_000,
    })
    const { totalMs, ...parts } = stages
    expect(Object.values(parts).reduce((a, b) => a + b)).toBe(totalMs)
  })

  it("names the stage a run never reported instead of counting it as zero", () => {
    expect(splitStages(0, 1, marks.slice(0, 3), first)).toBe("study.run reported no post stage")
  })

  it("splits the re-solve into its mesh (every attempt) and its solve", () => {
    expect(splitResolve(marks, { ...first, nodes: 600_000, elements: 400_000 })).toEqual({
      meshMs: 21_000,
      meshAttempts: 2,
      solveMs: 25_000,
      nodes: 600_000,
      elements: 400_000,
      solver: "pastix",
    })
    expect(
      splitResolve(
        marks.filter((m) => m.within !== 0.5),
        first,
      ),
    ).toBeNull()
  })
})

describe("the 200k-element target", () => {
  const stages = splitStages(3_000, 82_000, marks, first)
  if (typeof stages === "string") throw new Error(stages)

  it("names the largest stage and how far over 60 s the study is", () => {
    expect(gapOf(stages)).toEqual({ stage: "resolveMs", overMs: 25_000 })
  })

  it("is met under 60 s", () => {
    expect(gapOf({ ...stages, totalMs: 59_000 })).toBeNull()
  })

  it("is stated in the report", () => {
    const record: TimingsRecord = {
      generatedAt: "2026-12-07T00:00:00Z",
      git: "abc1234",
      machine: {
        platform: "darwin-arm64",
        cpu: "Apple M5 Pro",
        cores: 18,
        topCores: 6,
        memoryGb: 24,
      },
      part: "examples/l-bracket.step",
      noisy: false,
      rows: [
        {
          build: "pastix",
          meshSize: "0.75 mm",
          target: 200_000,
          measurements: [
            {
              load: { start: 1, peak: 2, swappedMb: 0 },
              nodes: 300_000,
              elements: 200_000,
              solver: "pastix",
              stages,
              resolve: null,
              answer: { verdict: "pass", peakMpa: 100, trusted: true, equilibriumPct: 0.001 },
              longestStallMs: 4_000,
            },
          ],
          failures: [],
          median: stages,
        },
      ],
    }
    expect(timingsMarkdown(record)).toContain(
      "not met, 25.0 s over; the largest stage is singularity re-solve (46.0 s)",
    )
  })
})

describe("three runs", () => {
  const stages = splitStages(3_000, 82_000, marks, first)
  if (typeof stages === "string") throw new Error(stages)

  it("record the median of each stage on its own", () => {
    const slow = { ...stages, ccxMs: 90_000, totalMs: 155_000 }
    const fast = { ...stages, meshMs: 1_000, totalMs: 76_000 }
    expect(medianStages([slow, stages, fast])).toEqual({ ...stages, meshMs: 10_000 })
    expect(medianStages([])).toBeNull()
  })

  it("find the longest time the progress bar stood still", () => {
    expect(longestStallMs(marks, 82_000)).toBe(25_000)
    expect(longestStallMs([], 3_000)).toBe(3_000)
  })
})

describe("sections other commands write into REPORT.md", () => {
  const timings = `${TIMINGS.start}\ntimes, $& and $1 kept literally\n${TIMINGS.end}`
  const simjeb = `${SIMJEB.start}\nbrackets\n${SIMJEB.end}`
  const previous = `# Report\n\nold tables\n\n${timings}\n\n${simjeb}\n`

  it("survive a rewrite of the suite's tables", () => {
    const rewritten = keepingBlocks("# Report\n\nnew tables\n", previous)
    expect(rewritten).toContain("new tables")
    expect(rewritten).not.toContain("old tables")
    expect(markedBlock(rewritten, TIMINGS)).toBe(timings)
    expect(markedBlock(rewritten, SIMJEB)).toBe(simjeb)
  })

  it("replace only their own block", () => {
    const updated = withMarkedBlock(previous, TIMINGS, `${TIMINGS.start}\nnew\n${TIMINGS.end}`)
    expect(updated).toContain("old tables")
    expect(markedBlock(updated, SIMJEB)).toBe(simjeb)
    expect(updated).not.toContain("$&")
  })
})
