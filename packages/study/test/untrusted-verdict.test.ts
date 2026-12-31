import {
  type MeshStudy,
  type ResultSummary,
  type StaticSummary,
  VERDICT_OUTCOMES,
} from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { summary as fixture } from "../../contracts/test/summary-fixture"
import {
  UNTRUSTED_HEADLINE,
  UNTRUSTED_NOTE,
  VERDICT_PASS,
  concluded,
  judgedAgain,
  meshStudyOf,
  unjudged,
  withMeshStudy,
} from "../src/index"
import { bracketStudy } from "./helpers"

/*
 * "Holds" beside a red badge reads as a pass. No result that failed a quality check may say a part
 * passes, whichever way it came to be red: as solved, by a later mesh study, or kept by an older
 * Loadpath that said so.
 */

type Check = ResultSummary["quality"]["checks"][number]
type Outcome = (typeof VERDICT_OUTCOMES)[number]

const FAILED: Check = {
  id: "convergence",
  status: "fail",
  message: "The safety factor went from 3.63 to 3.17 on a finer mesh.",
}
const WARNED: Check = { id: "singularity", status: "warn", message: "One corner is excluded." }

const STAMP = { name: "Example", version: "1", fingerprint: "0" }

const HEADLINE = "Holds: safety factor 3.17 against a target of 2."
const said = (outcome: Outcome, headline = HEADLINE): ResultSummary["verdict"] => ({
  outcome,
  headline,
  detail: "Weakest at the fillet.",
  pass: VERDICT_PASS[outcome],
  motion: { kind: "small", share: 0.01 },
  missed: outcome === "fails" ? ["targetSafetyFactor"] : [],
  notes: ["A note."],
})

describe("a run that failed a quality check", () => {
  it.each(["holds", "yieldsLocally", "belowStandard"] as const)(
    "gives no verdict instead of %s, and says which check failed",
    (outcome) => {
      const { verdict, badge } = concluded(said(outcome), [WARNED, FAILED])
      expect(badge).toBe("red")
      expect(verdict).toMatchObject({
        outcome: "unchecked",
        pass: null,
        headline: UNTRUSTED_HEADLINE,
        detail: FAILED.message,
        notes: ["A note."],
      })
    },
  )

  it.each(["fails", "yields", "buckles"] as const)(
    "still says %s, with one note that the number may move",
    (outcome) => {
      const once = concluded(said(outcome, "Fails: as it was."), [FAILED])
      expect(once.verdict).toEqual({
        ...said(outcome, "Fails: as it was."),
        notes: [UNTRUSTED_NOTE, "A note."],
      })
      expect(concluded(once.verdict, [FAILED]).verdict).toEqual(once.verdict)
    },
  )

  it("explains the most serious failure first", () => {
    const unbalanced: Check = {
      id: "equilibrium",
      status: "fail",
      message: "Reactions miss the loads by 12%.",
    }
    expect(concluded(said("holds"), [FAILED, unbalanced]).verdict.detail).toBe(unbalanced.message)
  })

  it("leaves an amber or green result exactly as it was", () => {
    for (const outcome of VERDICT_OUTCOMES)
      for (const checks of [[], [WARNED]])
        expect(concluded(said(outcome), checks).verdict).toEqual(said(outcome))
  })
})

const studied = (values: readonly [number, number, number]): MeshStudy => ({
  region: "part",
  direction: "coarser",
  meshes: [],
  quantities: [meshStudyOf({ quantity: "vonMises", values, h: [1, 1.5, 2.25] })],
  excluded: [],
  reason: null,
  timings: { meshMs: 1, solveMs: 1 },
})
const DIVERGING = studied([172, 141, 118])
const SETTLED = studied([99.5, 98.875, 97.46875])

const solved: StaticSummary = {
  ...fixture,
  verdict: said("holds"),
  quality: { badge: "amber", checks: [WARNED] },
}

describe("a mesh study after the run", () => {
  it("takes the pass back when a number diverges, and a settled study returns it", () => {
    const diverged = withMeshStudy(solved, DIVERGING, false)
    expect(diverged.quality.badge).toBe("red")
    expect(diverged.verdict).toMatchObject({ pass: null, headline: UNTRUSTED_HEADLINE })
    expect(withMeshStudy(diverged, SETTLED, false)).toEqual(withMeshStudy(solved, SETTLED, false))
    expect(withMeshStudy(diverged, SETTLED, false).verdict.pass).toBe(true)
  })
})

const again = (kept: ResultSummary) =>
  judgedAgain(kept, { analysis: bracketStudy().analysis, partSize: 80 })

describe("a run kept by an older Loadpath", () => {
  const red = { badge: "red", checks: [FAILED] } as const

  it("no longer says it holds beside a red badge", () => {
    expect(again({ ...solved, quality: red }).verdict).toMatchObject({
      outcome: "unchecked",
      headline: UNTRUSTED_HEADLINE,
    })
  })

  it("gets its pass back when a new mesh study settles", () => {
    // As an older Loadpath left it: a diverged study, and "Holds" beside its red badge.
    const { beforeMeshStudy: _, ...diverged } = withMeshStudy(solved, DIVERGING, false)
    const kept: StaticSummary = { ...diverged, verdict: solved.verdict }
    const opened = again(kept)
    expect(opened.verdict.headline).toBe(UNTRUSTED_HEADLINE)
    if (opened.analysis !== "static") throw new Error("expected a static run")
    const settled = withMeshStudy(solved, SETTLED, false)
    expect(withMeshStudy(opened, SETTLED, false)).toEqual(settled)
    // Saved by this Loadpath and opened once more, it still can.
    const reopened = again(opened)
    expect(reopened).toEqual(opened)
  })

  it("does not say it holds again when the company standards are judged afresh", () => {
    const deviation = "PLA is not allowed by the company standards."
    const kept: ResultSummary = {
      ...solved,
      quality: red,
      verdict: said("belowStandard", "Holds, below company standard: safety factor 3.17."),
      standards: {
        state: "applied",
        stamp: STAMP,
        deviations: [deviation],
        blocking: [deviation],
        before: { ...said("holds"), status: "warning", badge: "red" },
      },
    }
    const opened = again(kept)
    expect(opened.verdict.headline).toBe(UNTRUSTED_HEADLINE)
    expect(opened.standards).toMatchObject({ deviations: [deviation] })
    expect(unjudged(opened).verdict).toMatchObject({ pass: null, headline: UNTRUSTED_HEADLINE })
  })

  it("reads as it did when it is amber", () => {
    expect(again(solved)).toEqual(solved)
  })
})
