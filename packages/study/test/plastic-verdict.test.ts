import { parseQuantity, type PlasticLimit } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type VerdictInput, verdictCriteria, verdictOf, verdictTitle } from "../src"

/*
 * The verdict of a run with plasticity (PRD H10): judged by plastic strain, not yield. A part that
 * yields a little and springs back holds with a permanent set; one past the limit fails. The
 * headline says where the limit came from: the study's own, half the elongation, or a steel default.
 */

const base: VerdictInput = {
  criteria: { targetSafetyFactor: null, maxDisplacement: null },
  displacement: 0.3,
  peakVonMises: 260,
  minSf: 0.96,
  motion: { kind: "small", share: 0.003 },
  material: {
    name: "Steel S355",
    yield: Result.getOrThrow(parseQuantity("250 MPa", "pressure")).value,
  },
}

const code: PlasticLimit = {
  from: "code",
  value: 0.05,
  material: "Steel S355",
  elongation: 0.2,
  source: "a test",
}
const steelDefault: PlasticLimit = { from: "steelDefault", value: 0.05, material: "Steel S355" }
const study = (value: number): PlasticLimit => ({ from: "study", value })

describe("a plastic verdict", () => {
  it("yields locally, within the limit, with the permanent set in the headline", () => {
    const v = verdictOf({
      ...base,
      plastic: { peak: { value: 0.004, region: "the fillet" }, limit: code, permanentSet: 0.02 },
    })
    expect(v.outcome).toBe("yieldsLocally")
    expect(v.pass).toBe(true)
    expect(v.headline).toBe(
      "Yields locally: 0.4% plastic strain at the fillet, below the 5% limit; springs back with 0.02 mm permanent set.",
    )
  })

  it("fails past the limit, saying by how much, whatever the safety factor", () => {
    const v = verdictOf({
      ...base,
      plastic: { peak: { value: 0.072, region: "the fillet" }, limit: code, permanentSet: 1.2 },
    })
    expect(v.outcome).toBe("fails")
    expect(v.headline).toBe("Fails: 7.2% plastic strain at the fillet, above the 5% limit.")
    expect(
      verdictTitle(
        v.outcome,
        verdictCriteria({
          ...base,
          plastic: { peak: { value: 0.072, region: "x" }, limit: code, permanentSet: null },
        }),
        v.motion,
      ),
    ).toBe("Fails on plastic strain")
  })

  it("names a limit set from the elongation, the study's own, and a steel default", () => {
    const elongation: PlasticLimit = {
      from: "elongation",
      value: 0.04,
      material: "Aluminium 7075-T6 (sheet)",
      elongation: 0.08,
      source: "MIL-HDBK-5J (2003), Table 3.7.6.0(b1)",
    }
    const peak = { value: 0.045, region: "the lug" }
    expect(
      verdictOf({ ...base, plastic: { peak, limit: elongation, permanentSet: null } }).headline,
    ).toBe(
      "Fails: 4.5% plastic strain at the lug, above the 4% limit, half its elongation at break.",
    )
    expect(
      verdictOf({ ...base, plastic: { peak, limit: study(0.06), permanentSet: null } }).headline,
    ).toBe("Yields locally: 4.5% plastic strain at the lug, below the study's 6% limit.")
    expect(
      verdictOf({ ...base, plastic: { peak, limit: steelDefault, permanentSet: null } }).headline,
    ).toBe(
      "Yields locally: 4.5% plastic strain at the lug, below the 5% default limit, taken from steel.",
    )
  })

  it("holds when the part stays elastic, and still judges a safety-factor target asked for", () => {
    const elastic = verdictOf({
      ...base,
      minSf: 1.4,
      plastic: { peak: null, limit: code, permanentSet: null },
    })
    expect(elastic.outcome).toBe("holds")
    expect(elastic.headline).toContain("stays elastic")
    const target = verdictOf({
      ...base,
      criteria: { targetSafetyFactor: 2, maxDisplacement: null },
      plastic: { peak: { value: 0.004, region: "the fillet" }, limit: code, permanentSet: null },
    })
    expect(target.outcome).toBe("fails")
    expect(target.headline).toContain("against a target of 2")
  })

  it("leaves a linear run's verdict as it was: above yield is Yields", () => {
    expect(verdictOf(base).outcome).toBe("yields")
  })
})
