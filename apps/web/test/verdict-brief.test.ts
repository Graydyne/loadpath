import {
  type CandidateRecord,
  type RunRecord,
  judgeCandidates,
  standingOf,
  verdictDiff,
} from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { changeBrief } from "../src/lib/verdict-brief"

/* The verdict card's one change line: short, while agents keep the full paragraph. */

const BEFORE: RunRecord = {
  finishedAt: "2026-12-01T10:00:00.000Z",
  outcome: "fails",
  safetyFactor: 1.89,
  target: 2,
  displacement: 0.13,
  displacementLimit: null,
  weakest: "the bore of the hole",
  massKg: 0.267,
  trust: "amber",
  part: { file: "plate.step", sha256: "a" },
  setup: "s",
}
const AFTER: RunRecord = {
  ...BEFORE,
  finishedAt: "2026-12-01T10:05:00.000Z",
  outcome: "holds",
  safetyFactor: 2.07,
  weakest: "the edge of the left hole",
  massKg: 0.263,
  trust: "green",
  part: { file: "plate.step", sha256: "b" },
}

const record = (n: number, over: Partial<CandidateRecord>): CandidateRecord => ({
  n,
  file: "plate.step",
  sha256: String(n).repeat(64),
  finishedAt: `2026-12-01T10:0${n}:00.000Z`,
  trust: "green",
  untrusted: [],
  singularPeak: false,
  massKg: 0.27,
  safetyFactor: 2.5,
  peakStress: 100,
  displacement: 0.1,
  probe: null,
  frequency: null,
  loadFactor: null,
  ...over,
})
const LIMITS = {
  safetyFactor: { limit: 2, set: true },
  displacement: null,
  frequency: null,
  loadFactor: null,
}

describe("the verdict card's change line", () => {
  it("says the safety factor's move, the verdict's change, the mass and the standing", () => {
    const state = judgeCandidates(
      [record(1, { massKg: 0.267 }), record(2, { massKg: 0.263, safetyFactor: 2.07 })],
      { minimise: "mass" },
      LIMITS,
    )
    const standing = standingOf(state, 2, 1) ?? undefined
    expect(changeBrief(verdictDiff(BEFORE, AFTER), standing)).toBe(
      "Up from 1.89 last run, now holds. 4 g lighter. New best.",
    )
  })

  it("names a candidate that cannot count in a few words", () => {
    const state = judgeCandidates(
      [
        record(1, {}),
        record(2, { massKg: 0.198, safetyFactor: null, singularPeak: true, trust: "amber" }),
      ],
      { minimise: "mass" },
      LIMITS,
    )
    expect(changeBrief(undefined, standingOf(state, 2, 1) ?? undefined)).toBe(
      "Can't count: peak at a sharp corner.",
    )
    expect(state.title).toBe("Lightest that holds at safety factor 2")
  })

  it("says nothing on a first run with no goal", () => {
    expect(changeBrief(undefined, undefined)).toBeNull()
  })
})
