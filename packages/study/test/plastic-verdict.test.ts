import { parseQuantity } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  DEFAULT_PLASTIC_STRAIN_LIMIT,
  type VerdictInput,
  verdictCriteria,
  verdictOf,
  verdictTitle,
} from "../src"

/*
 * The verdict of a run with plasticity (PRD H10): judged by plastic strain, not yield. A part that
 * yields a little and springs back holds with a permanent set; one past the limit fails.
 */

const base: VerdictInput = {
  criteria: { targetSafetyFactor: null, maxDisplacement: null },
  displacement: 0.3,
  peakVonMises: 260,
  minSf: 0.96,
  material: {
    name: "Steel S355",
    yield: Result.getOrThrow(parseQuantity("250 MPa", "pressure")).value,
  },
}

describe("a plastic verdict", () => {
  it("yields locally, within the limit, with the permanent set in the headline", () => {
    const v = verdictOf({
      ...base,
      plastic: {
        peak: { value: 0.004, region: "the fillet" },
        limit: DEFAULT_PLASTIC_STRAIN_LIMIT,
        permanentSet: 0.02,
      },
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
      plastic: { peak: { value: 0.072, region: "the fillet" }, limit: 0.05, permanentSet: 1.2 },
    })
    expect(v.outcome).toBe("fails")
    expect(v.headline).toBe("Fails: 7.2% plastic strain at the fillet, above the 5% limit.")
    expect(
      verdictTitle(
        v.outcome,
        verdictCriteria({
          ...base,
          plastic: { peak: { value: 0.072, region: "x" }, limit: 0.05, permanentSet: null },
        }),
      ),
    ).toBe("Fails on plastic strain")
  })

  it("holds when the part stays elastic, and still judges a safety-factor target asked for", () => {
    const elastic = verdictOf({
      ...base,
      minSf: 1.4,
      plastic: { peak: null, limit: 0.05, permanentSet: null },
    })
    expect(elastic.outcome).toBe("holds")
    expect(elastic.headline).toContain("stays elastic")
    const target = verdictOf({
      ...base,
      criteria: { targetSafetyFactor: 2, maxDisplacement: null },
      plastic: { peak: { value: 0.004, region: "the fillet" }, limit: 0.05, permanentSet: null },
    })
    expect(target.outcome).toBe("fails")
    expect(target.headline).toContain("against a target of 2")
  })

  it("leaves a linear run's verdict as it was: above yield is Yields", () => {
    expect(verdictOf(base).outcome).toBe("yields")
  })
})
