import {
  type CandidateRecord,
  NO_READINGS,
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
})
const LIMITS = {
  safetyFactor: { limit: 2, set: true },
  displacement: null,
  frequency: null,
  loadFactor: null,
  criteria: { targetSafetyFactor: 2 },
}

describe("the verdict card's change line", () => {
  it("says the safety factor's move and the verdict's change, then the mass against the best", () => {
    const state = judgeCandidates(
      [record(1, { massKg: 0.267 }), record(2, { massKg: 0.263, safetyFactor: 2.07 })],
      { minimise: "mass" },
      LIMITS,
    )
    const standing = standingOf(state, 2, { before: 1, again: false }) ?? undefined
    expect(changeBrief(verdictDiff(BEFORE, AFTER), standing)).toBe(
      "Up from 1.89 last run, now holds. New best, 4 g lighter than candidate 1.",
    )
  })

  // The founder's card: candidate 5 run again after candidate 6 (lighter, below target) said
  // "6 g heavier. New best." The mass against the run before is not the news; the best is.
  it("says a version run again is back to the best, not a new best", () => {
    const state = judgeCandidates(
      [
        record(4, { massKg: 0.166, safetyFactor: 2.06 }),
        record(5, { massKg: 0.162, safetyFactor: 2.04 }),
        record(6, { massKg: 0.156, safetyFactor: 1.94 }),
      ],
      { minimise: "mass" },
      LIMITS,
    )
    const six: RunRecord = { ...BEFORE, safetyFactor: 1.94, massKg: 0.156 }
    const five: RunRecord = { ...AFTER, safetyFactor: 2.04, massKg: 0.162 }
    const again = standingOf(state, 5, { before: 5, again: true }) ?? undefined
    expect(changeBrief(verdictDiff(six, five), again)).toBe(
      "Up from 1.94 last run, now holds. Back to the best, candidate 5.",
    )
    const behind = standingOf(state, 4, { before: 5, again: true }) ?? undefined
    expect(changeBrief(undefined, behind)).toBe("Same as candidate 4; candidate 5 is still best.")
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
    expect(
      changeBrief(undefined, standingOf(state, 2, { before: 1, again: false }) ?? undefined),
    ).toBe("Can't count: peak at a sharp corner.")
    expect(state.title).toBe("Lightest that holds at safety factor 2")
  })

  it("says nothing on a first run with no goal", () => {
    expect(changeBrief(undefined, undefined)).toBeNull()
  })
})
