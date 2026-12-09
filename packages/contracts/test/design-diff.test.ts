import { describe, expect, it } from "vitest"
import { type RunRecord, massText, verdictDiff } from "../src/index"

/*
 * The verdict diff: two runs of a study, the second after the part or setup changed, said in one
 * paragraph a person or agent reads without opening either run.
 */

const run = (over: Partial<RunRecord> = {}): RunRecord => ({
  finishedAt: "2026-12-08T10:00:00.000Z",
  outcome: "holds",
  safetyFactor: 2.4,
  target: 2,
  displacement: 0.12,
  displacementLimit: null,
  weakest: "the left bolt hole in the base",
  massKg: 0.182,
  trust: "green",
  part: { file: "bracket.step", sha256: "a" },
  setup: "s1",
  ...over,
})

describe("verdictDiff", () => {
  it("says the safety factor against its target, where the weakest spot went, the mass and trust", () => {
    const diff = verdictDiff(
      run(),
      run({
        outcome: "fails",
        safetyFactor: 1.9,
        weakest: "the slot in the top of the base",
        massKg: 0.171,
        part: { file: "bracket.step", sha256: "b" },
      }),
    )
    expect(diff.text).toBe(
      "Safety factor 2.40 → 1.90 (target 2): now fails. The weakest spot moved from the left bolt hole in the base to the slot in the top of the base. Mass 182 g → 171 g. Trust: unchanged (trusted).",
    )
    expect(diff).toMatchObject({ partChanged: true, outcomeChanged: true, weakestMoved: true })
  })

  it("says what stayed the same as plainly as what changed", () => {
    const diff = verdictDiff(run(), run({ safetyFactor: 2.6, trust: "amber" }))
    expect(diff.text).toBe(
      "Safety factor 2.40 → 2.60 (target 2): still holds. The weakest spot is still at the left bolt hole in the base. Mass unchanged (182 g). Trust: trusted → trusted with caveats.",
    )
    expect(diff).toMatchObject({ partChanged: false, outcomeChanged: false, weakestMoved: false })
  })

  it("says the verdict in words when a run has no safety factor, and a displacement limit when set", () => {
    const diff = verdictDiff(
      run({ safetyFactor: null, outcome: "unchecked", displacementLimit: 0.5 }),
      run({ safetyFactor: null, outcome: "fails", displacement: 0.62, displacementLimit: 0.5 }),
    )
    expect(diff.text).toMatch(
      /^No verdict before, fails now\. Displacement 0\.12 → 0\.62 mm \(limit 0\.5 mm\)\./,
    )
  })

  it("names a changed target", () => {
    expect(verdictDiff(run(), run({ target: 3, outcome: "fails" })).text).toMatch(
      /^Safety factor 2\.40, unchanged \(target 2 → 3\): now fails\./,
    )
  })

  it("never says a face id", () => {
    const diff = verdictDiff(run(), run({ weakest: "the top of the base", outcome: "yields" }))
    expect(diff.text).not.toMatch(/\bf\d+\b/)
  })
})

describe("massText", () => {
  it("writes grams below a kilogram and kilograms above", () => {
    expect(massText(0.18237)).toBe("182 g")
    expect(massText(2.4567)).toBe("2.46 kg")
    expect(massText(1234)).toBe("1.23 t")
  })

  it("names the body the weakest spot is in, on a part of several bodies", () => {
    const moved = verdictDiff(
      run({ weakest: "the edge of the tab", body: "the aluminium strip" }),
      run({ weakest: "the corner of the base", body: "the steel strip" }),
    )
    expect(moved.text).toContain(
      "The weakest spot moved from the aluminium strip, at the edge of the tab, to the steel strip, at the corner of the base.",
    )
    const stayed = verdictDiff(
      run({ weakest: "the edge of the tab", body: "the aluminium strip" }),
      run({ weakest: "the edge of the tab", body: "the aluminium strip", safetyFactor: 2.6 }),
    )
    expect(stayed.text).toContain(
      "The weakest spot is still in the aluminium strip, at the edge of the tab.",
    )
  })

  it("says a verdict that is no longer given without calling it one", () => {
    const gone = verdictDiff(
      run({ outcome: "yields", safetyFactor: 0.77, target: null }),
      run({ outcome: "unchecked", safetyFactor: 1.69, target: null }),
    )
    expect(gone.text).toMatch(/^Safety factor 0\.77 → 1\.69: no longer yields\./)
    const none = verdictDiff(
      run({ outcome: "unchecked", safetyFactor: 1.5, target: null }),
      run({ outcome: "unchecked", safetyFactor: 1.6, target: null }),
    )
    expect(none.text).toMatch(/^Safety factor 1\.50 → 1\.60\. /)
  })

  it("says how a connection changed, and does not blame the part for it", () => {
    const pair = "the root half and the tip half"
    const diff = verdictDiff(
      run({ connections: [{ between: pair, kind: "bonded" }] }),
      run({ outcome: "fails", safetyFactor: 1.2, connections: [{ between: pair, kind: "apart" }] }),
    )
    expect(diff.text).toContain("Connections: the root half and the tip half bonded → apart.")
    expect(diff.partChanged).toBe(false)
    const same = verdictDiff(
      run({ connections: [{ between: pair, kind: "bonded" }] }),
      run({ connections: [{ between: pair, kind: "bonded" }] }),
    )
    expect(same.text).not.toContain("Connections")
  })
})
