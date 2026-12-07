import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { SIMJEB_END, SIMJEB_START } from "../src/report.ts"
import type { BracketRun, LoadCaseResult } from "../src/simjeb.ts"
import { simjebMarkdown } from "../src/simjeb-report.ts"
import {
  type PublishedRun,
  decodePublished,
  encodePublished,
  mergePublished,
  reportedBrackets,
} from "../src/simjeb-results.ts"

const solved = { optistruct: 1.6, c3d4: 1.6, c3d10: 1.78 }
const ran = (displacement: number): LoadCaseResult["loadpath"] => ({
  ran: true,
  displacement,
  vonMises: 900,
  stress: {
    rough: 5,
    probed: 60,
    trusted: 40,
    median: 0.02,
    p90: 0.04,
    hotspot: { loadpath: 1020, reference: 1000, error: 0.02 },
  },
  convergence: { status: "pass", growthPct: 1.2 },
  seconds: 50,
})
const bracket = (
  id: number,
  peaks: LoadCaseResult["peaks"] = solved,
  loadpath: LoadCaseResult["loadpath"] = ran(1.77),
): BracketRun => ({
  id,
  meshSize: "3 mm",
  reference: {
    c3d4: { failure: peaks.c3d4 === null ? "C3D4 not solved yet" : null, seconds: 10 },
    c3d10: { failure: peaks.c3d10 === null ? "C3D10 not solved yet" : null, seconds: 500 },
  },
  failure: null,
  elements: 65_000,
  importSeconds: 3,
  cases: (["ver", "hor", "dia", "tor"] as const).map((key) => ({ key, peaks, loadpath })),
  seconds: 200,
})
/** `runs` as publishing them alone stores them. */
const publish = (runs: readonly BracketRun[]): PublishedRun[] => {
  const merged = mergePublished([], runs, "")
  if (Result.isFailure(merged)) throw new Error(merged.failure)
  return merged.success
}
/** The REPORT.md that publishing `runs` writes. */
const report = (runs: readonly PublishedRun[]) =>
  `# Report\n\n${simjebMarkdown(runs, "2026-12-07T00:00:00Z")}\n`

describe("publishing a subset of the SimJEB brackets", () => {
  const published = publish([
    bracket(339),
    bracket(65),
    bracket(379, solved, {
      ran: false,
      stoppedBy: "loadpath",
      failure: "could not find the coupled faces",
      seconds: 0,
    }),
  ])

  it("replaces only the brackets that ran, in place, and keeps every other one", () => {
    const merged = mergePublished(published, [bracket(379)], report(published))
    expect(Result.isSuccess(merged)).toBe(true)
    if (Result.isFailure(merged)) return
    expect(merged.success.map((r) => r.id)).toEqual([339, 65, 379])
    expect(merged.success[2]?.cases[0]?.loadpath.ran).toBe(true)
    // A bracket new to the report is added after the others.
    const added = mergePublished(published, [bracket(124)], report(published))
    expect(Result.isSuccess(added) && added.success.map((r) => r.id)).toEqual([339, 65, 379, 124])
  })

  it("refuses when REPORT.md shows brackets the published results do not hold", () => {
    // The results file was lost (or never written): publishing two brackets must not drop 18.
    const merged = mergePublished([], [bracket(379), bracket(124)], report(published))
    expect(Result.isFailure(merged) && merged.failure).toContain("339, 65")
  })

  it("refuses to replace a bracket's solved references with unsolved ones", () => {
    const unsolved = bracket(379, { optistruct: 1.6, c3d4: null, c3d10: null })
    const merged = mergePublished(published, [unsolved], report(published))
    expect(Result.isFailure(merged) && merged.failure).toContain("379")
    expect(Result.isFailure(merged) && merged.failure).toContain("--part references")
  })

  it("refuses to publish a harness error as a Loadpath outcome", () => {
    // The harness could not read study.run's answer (a contract change in flight): that says
    // nothing about Loadpath, so it must not reach REPORT.md as "set-up failed".
    const unreadable = bracket(379, solved, {
      ran: false,
      stoppedBy: "harness",
      failure: "study.run answered an unexpected value",
      seconds: 37,
    })
    const merged = mergePublished(published, [unreadable], report(published))
    expect(Result.isFailure(merged) && merged.failure).toContain("harness error")
    expect(Result.isFailure(merged) && merged.failure).toContain("379")
  })

  it("reads the bracket ids back from the SimJEB section of REPORT.md", () => {
    expect(reportedBrackets(report(published))).toEqual([339, 65, 379])
    expect(reportedBrackets("# Report\n")).toEqual([])
    expect(reportedBrackets(`${SIMJEB_START}\nno table\n${SIMJEB_END}`)).toEqual([])
  })

  it("stores what the report shows, and renders the same section from it", () => {
    const decoded = decodePublished(encodePublished(published))
    if (Result.isFailure(decoded)) throw new Error(decoded.failure)
    expect(simjebMarkdown(decoded.success, "2026-12-07T00:00:00Z")).toBe(
      simjebMarkdown(published, "2026-12-07T00:00:00Z"),
    )
    expect(Result.isFailure(decodePublished('{"runs": [{"id": "x"}]}'))).toBe(true)
  })
})
