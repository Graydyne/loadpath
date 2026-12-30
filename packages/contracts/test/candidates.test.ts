import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  AnalysisSettingsSchema,
  type CandidateRecord,
  NO_READINGS,
  CandidateRecordSchema,
  type Goal,
  type GoalLimits,
  candidateVersionText,
  decodeCommand,
  judgeCandidates,
  standingOf,
} from "../src"

/* The design goal and the candidate list: what a goal may say, and how candidates rank. */

const goalCommand = (goal: unknown) => decodeCommand({ cmd: "study.goal", goal })

describe("the design goal", () => {
  it.each([
    [{ minimise: "mass" }],
    [{ maximise: "safetyFactor" }],
    [{ minimise: "displacement" }],
    [{ minimise: "displacement", at: [80, 10, 5] }],
    [{ maximise: "frequency" }],
    [null],
  ])("accepts %j", (goal) => {
    expect(Result.isSuccess(goalCommand(goal))).toBe(true)
  })

  it.each([
    // One quantity, one direction: never both, never neither.
    [{ minimise: "mass", maximise: "safetyFactor" }],
    [{}],
    // A quantity only has the direction that improves it.
    [{ maximise: "mass" }],
    [{ minimise: "safetyFactor" }],
    [{ minimise: "frequency" }],
    // A point is only for displacement.
    [{ minimise: "mass", at: [0, 0, 0] }],
    [{ minimise: "displacement", at: [0, 0] }],
    [{ minimise: "volume" }],
  ])("refuses %j", (goal) => {
    expect(Result.isFailure(goalCommand(goal))).toBe(true)
  })

  it("is only stored with an objective its study type produces", () => {
    const decode = Schema.decodeUnknownResult(AnalysisSettingsSchema)
    const modal = {
      type: "modal",
      modes: 6,
      range: null,
      criteria: { minFrequency: null, avoid: [] },
    }
    expect(Result.isSuccess(decode({ ...modal, goal: { maximise: "frequency" } }))).toBe(true)
    // A frequency study has no peak stress to minimise.
    expect(Result.isFailure(decode({ ...modal, goal: { minimise: "peakStress" } }))).toBe(true)
    const statics = { type: "static", criteria: { targetSafetyFactor: 2, maxDisplacement: null } }
    expect(Result.isFailure(decode({ ...statics, goal: { maximise: "frequency" } }))).toBe(true)
  })
})

const LIMITS: GoalLimits = {
  safetyFactor: { limit: 2, set: true },
  displacement: null,
  frequency: null,
  loadFactor: null,
  criteria: { targetSafetyFactor: 2 },
}
const LIGHTER: Goal = { minimise: "mass" }

let seq = 0
const record = (over: Partial<CandidateRecord>): CandidateRecord => {
  seq += 1
  return {
    n: seq,
    file: "bracket.step",
    sha256: `${String(seq).padStart(4, "0")}${"a".repeat(60)}`,
    finishedAt: "2026-12-09T14:04:00.000Z",
    trust: "green",
    untrusted: [],
    singularPeak: false,
    massKg: 0.25,
    safetyFactor: 2.5,
    peakStress: 100,
    displacement: 0.1,
    probe: null,
    frequency: null,
    loadFactor: null,
    motion: { kind: "small", share: 0.001 },
    verdict: {
      pass: true,
      headline: "Holds: safety factor 2.5 against a target of 2.",
      missed: [],
      belowStandard: null,
      criteria: { targetSafetyFactor: 2 },
      readings: {
        ...NO_READINGS,
        targetSafetyFactor: {
          value: over.safetyFactor === undefined ? 2.5 : over.safetyFactor,
          floor: 1,
        },
      },
    },
    ...over,
  }
}

/** A candidate as candidates.json held it before its motion and verdict were kept. */
const older = (over: Partial<CandidateRecord> = {}) => {
  const { motion: _, verdict: __, ...kept } = record(over)
  return Schema.decodeUnknownSync(CandidateRecordSchema)(kept)
}

describe("ranking candidates", () => {
  it("never makes an untrusted candidate best, however much better it is", () => {
    seq = 0
    const records = [
      record({ massKg: 0.25 }),
      record({ massKg: 0.212, safetyFactor: 2.04, trust: "amber" }),
      // Far lighter, but its mesh had not converged.
      record({
        massKg: 0.15,
        trust: "red",
        untrusted: ["its peak still changed with a finer mesh"],
      }),
      // Lighter, but every hot spot is a sharp corner: no trusted peak, so no safety factor.
      record({ massKg: 0.198, trust: "amber", singularPeak: true, safetyFactor: null }),
    ]
    const state = judgeCandidates(records, LIGHTER, LIMITS)
    expect(state.best).toBe(2)
    expect(state.candidates.map((c) => c.eligible)).toEqual([true, true, false, false])
    expect(standingOf(state, 2, { before: 1, again: false })?.line).toBe(
      "Candidate 2: 212 g, safety factor 2.04 (target ≥ 2). New best, 15% lighter than candidate 1.",
    )
    expect(standingOf(state, 3, { before: 2, again: false })?.line).toBe(
      "Candidate 3 would be lighter (150 g) but isn't trusted: its peak still changed with a finer mesh. Best is still candidate 2 (212 g).",
    )
    expect(standingOf(state, 4, { before: 2, again: false })?.line).toBe(
      "Candidate 4 would be lighter (198 g) but isn't trusted: its peak sits at a sharp corner, so it has no trusted peak stress. Best is still candidate 2 (212 g).",
    )
  })

  // The founder's card said "New best" for a version run again that was already the best.
  it("says a version run again is that candidate again, never a new best", () => {
    seq = 0
    const records = [
      record({ massKg: 0.166, safetyFactor: 2.06 }),
      record({ massKg: 0.162, safetyFactor: 2.04 }),
      record({ massKg: 0.156, safetyFactor: 1.94 }),
    ]
    const state = judgeCandidates(records, LIGHTER, LIMITS)
    expect(state.best).toBe(2)
    const best = standingOf(state, 2, { before: 2, again: true })
    expect(best?.kind).toBe("again")
    expect(best?.line).toBe(
      "Candidate 2 again (the same version): 162 g, safety factor 2.04 (target ≥ 2). Back to the best so far.",
    )
    const behind = standingOf(state, 1, { before: 2, again: true })
    expect(behind?.line).toBe(
      "Candidate 1 again (the same version): 166 g, safety factor 2.06 (target ≥ 2). Best is still candidate 2 (162 g).",
    )
    const missed = standingOf(state, 3, { before: 2, again: true })
    expect(missed?.line).toBe(
      "Candidate 3 again (the same version): 156 g; it misses the safety factor target: safety factor 1.94 (target ≥ 2). Best is still candidate 2 (162 g).",
    )
    for (const s of [best, behind, missed]) expect(s?.line).not.toContain("New best")
  })

  it("holds every candidate to the study's targets as they are now", () => {
    seq = 0
    const records = [
      record({ massKg: 0.3, safetyFactor: 3 }),
      record({ massKg: 0.2, safetyFactor: 1.5 }),
    ]
    // Below the target of 2 the lighter one cannot count;
    expect(judgeCandidates(records, LIGHTER, LIMITS).best).toBe(1)
    // with no target set it only has to hold (a safety factor of 1), so it is best.
    const unset = { ...LIMITS, safetyFactor: { limit: 1, set: false }, criteria: {} }
    expect(judgeCandidates(records, LIGHTER, unset).best).toBe(2)
    // Maximising the safety factor ranks the other way.
    expect(judgeCandidates(records, { maximise: "safetyFactor" }, unset).best).toBe(1)
  })

  it("never makes a candidate best that moves too far for a linear analysis", () => {
    seq = 0
    const records = [
      record({ massKg: 0.25 }),
      record({ massKg: 0.15, displacement: 218, motion: { kind: "small", share: 2.79 } }),
      // The same motion is no trouble to an analysis that follows it.
      record({ massKg: 0.2, displacement: 218, motion: { kind: "large" } }),
    ]
    const state = judgeCandidates(records, LIGHTER, LIMITS)
    expect(state.best).toBe(3)
    expect(state.candidates[1]).toMatchObject({ eligible: false, brief: "moves too far to judge" })
    expect(standingOf(state, 2, { before: 3, again: false })?.line).toBe(
      "Candidate 2 would be lighter (150 g) but moves too far to judge: 279 % of its size, further than a linear analysis can follow. Best is still candidate 3 (200 g).",
    )
  })

  // What no target decides stays, whatever the targets become.
  it("keeps a failure no criterion explains, and a broken company standard, under any targets", () => {
    seq = 0
    const kept = record({}).verdict
    if (kept === null) throw new Error("the fixture keeps a verdict")
    const loose = { ...LIMITS, safetyFactor: { limit: 1, set: false }, criteria: {} }
    const firstCycle = {
      ...kept,
      pass: false,
      headline: "Fails: it yields on the first cycle at the fillet.",
    }
    const standard = { ...kept, belowStandard: "Steel A36 is not allowed by Acme standards 3." }
    const state = judgeCandidates(
      [record({ verdict: firstCycle }), record({ verdict: standard })],
      LIGHTER,
      loose,
    )
    expect(state.best).toBeNull()
    expect(state.candidates.map((c) => c.reason)).toEqual([
      "fails: it yields on the first cycle at the fillet",
      "is below company standard: Steel A36 is not allowed by Acme standards 3",
    ])
  })

  it("judges a bolt weaker than the part against a target raised after the run", () => {
    seq = 0
    const kept = record({}).verdict
    if (kept === null) throw new Error("the fixture keeps a verdict")
    seq = 0
    const readings = { ...kept.readings, targetSafetyFactor: { value: 2.1, floor: 1 } }
    const raised = {
      ...LIMITS,
      safetyFactor: { limit: 2.4, set: true },
      criteria: { targetSafetyFactor: 2.4 },
    }
    // The part keeps 2.5; the bolt that governs does not.
    const bolted = [record({ verdict: { ...kept, readings } })]
    expect(judgeCandidates(bolted, LIGHTER, LIMITS).best).toBe(1)
    expect(judgeCandidates(bolted, LIGHTER, raised).candidates[0]).toMatchObject({
      eligible: false,
      reason: "has a safety factor of 2.10, below the target of 2.4",
    })
  })

  it("lists a candidate kept before its verdict was, but counts it only once run again", () => {
    seq = 0
    const statics = judgeCandidates([older()], LIGHTER, LIMITS)
    expect(statics.best).toBeNull()
    expect(standingOf(statics, 1, { before: null, again: false })?.line).toBe(
      "Candidate 1: 250 g; it was run before Loadpath kept each version's verdict; run this version again to count it. No candidate meets the goal yet.",
    )
  })

  it("says no candidate meets the goal when none does", () => {
    seq = 0
    const state = judgeCandidates([record({ safetyFactor: 1.2 })], LIGHTER, LIMITS)
    expect(state.best).toBeNull()
    expect(standingOf(state, 1, { before: null, again: false })?.line).toBe(
      "Candidate 1: 250 g; it misses the safety factor target: safety factor 1.20 (target ≥ 2). No candidate meets the goal yet.",
    )
  })

  it("names the file version of a candidate, since the CAD is never rewritten", () => {
    seq = 0
    const state = judgeCandidates([record({})], LIGHTER, LIMITS)
    const [best] = state.candidates
    if (best === undefined) throw new Error("no candidate")
    expect(candidateVersionText(best, new Date("2026-12-09T18:00:00.000Z"))).toMatch(
      /^Candidate 1 is bracket\.step as exported for the run at .+ \(version 0001aaaaaaaa\); export that version again to go back to it\.$/,
    )
  })
})
