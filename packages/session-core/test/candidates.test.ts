import {
  FaceIdSchema,
  type ResultSummary,
  type StaticSummary,
  VersionSchema,
  loadpathError,
} from "@loadpath/contracts"
import { type Study, verdictOf } from "@loadpath/study"
import { Effect, Result } from "effect"
import { describe, expect, it } from "vitest"
import { applyAll, bracketStudy } from "../../study/test/helpers"
import { NO_CANDIDATES } from "../src/candidate-list.ts"
import { designState, recordCandidate } from "../src/candidates.ts"
import type { RunResults } from "../src/state.ts"

/*
 * What a run's candidate keeps of its verdict, for a run whose bolted joint separates: a trusted
 * one, which a real solve of the example joint is not on a mesh a test can afford.
 */

const unused = () =>
  Result.fail(loadpathError("InternalError", "Not part of this test.", "Nothing to do."))

const runOf = (study: Study, summary: ResultSummary): RunResults => ({
  study,
  onTheseTools: true,
  solved: {
    summary,
    snapshot: { finishedAt: "2026-12-30T12:00:00.000Z", summary, skin: null, fields: null },
    meshKey: "m",
    bytes: 0,
    release: () => undefined,
    keep: () => null,
    probe: unused,
    render: unused,
    list: unused,
    export: () => Effect.die("unused"),
    report: () => Effect.die("unused"),
    converge: () => Effect.die("unused"),
  },
})

const BOLT = { itemId: "connector-1", bolt: "Bolt-1", between: ["the base", "the lid"] } as const

const AT = [0, 0, 0] as const

/** The run's summary, its joint in `state`, judged as the server judges it. */
const joined = (state: "closed" | "separated"): StaticSummary => ({
  analysis: "static",
  status: "ok",
  quality: { badge: "green", checks: [] },
  verdict: {
    ...verdictOf({
      criteria: { targetSafetyFactor: null, maxDisplacement: null, noSeparation: true },
      separation:
        state === "closed"
          ? { state }
          : { state, where: "Bolt-1's joint between the base and the lid separates" },
      minSf: 3,
      displacement: 0.1,
      motion: { kind: "small", share: 0.001 },
      peakVonMises: 90,
      material: { name: "Steel", yield: null },
    }),
    detail: "",
    notes: [],
  },
  peaks: {
    governing: { at: AT, region: "the fillet", faces: [FaceIdSchema.make("f1")] },
    vonMises: { value: 90, unit: "MPa", trusted: true, min: null },
    displacement: { value: 0.1, unit: "mm", at: AT, region: "the tip", min: null },
    safetyFactor: { min: 3, target: null, belowTarget: 0 },
  },
  reactions: [],
  appliedTotal: AT,
  joints: [
    {
      ...BOLT,
      kind: "contact",
      clamp: { tightened: 20_000, loaded: state === "closed" ? 9000 : 0 },
      state,
      jointConstant: null,
      textbookConstant: 0.3,
      slip: null,
    },
  ],
  mesh: { nodes: 1000, elements: 500, size: 2 },
  run: {
    toolchain: {
      loadpath: VersionSchema.make("0.0.0"),
      ccx: VersionSchema.make("2.24"),
      linearSolver: "pastix",
      gmsh: VersionSchema.make("4.15.2"),
      occ: VersionSchema.make("8.0.2"),
      elementType: "C3D10",
      meshSize: 2,
    },
    change: null,
  },
  singularities: [],
  limits: { yield: 270, maxDisplacement: null },
  units: { length: "mm", force: "N", stress: "MPa" },
})

const study = applyAll(bracketStudy(), [
  { cmd: "study.set", noSeparation: true },
  { cmd: "study.goal", goal: { minimise: "mass" } },
])

const judged = (state: "closed" | "separated", now: Study) => {
  const core = { candidates: NO_CANDIDATES, standards: { state: "none" } as const }
  recordCandidate(core, study, runOf(study, joined(state)))
  return designState(core, now)
}

describe("a version whose bolted joint separates", () => {
  it("is never best while the study asks for no separation, with the verdict's reason", () => {
    const state = judged("separated", study)
    expect(state?.best).toBeNull()
    expect(state?.candidates[0]).toMatchObject({
      brief: "a joint separates",
      reason: "fails: Bolt-1's joint between the base and the lid separates",
    })
    expect(judged("closed", study)?.best).toBe(1)
  })

  it("counts once the study stops asking, with no new run, and not if it asks for more", () => {
    const relaxed = applyAll(study, [{ cmd: "study.set", noSeparation: null }])
    expect(judged("separated", relaxed)?.best).toBe(1)
    const limited = applyAll(study, [{ cmd: "study.set", maxDisplacement: "1 m" }])
    expect(judged("separated", limited)?.candidates[0]).toMatchObject({
      eligible: false,
      reason: "has a bolted joint that separates",
    })
  })
})
