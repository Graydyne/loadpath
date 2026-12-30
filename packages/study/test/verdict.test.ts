import {
  VERDICT_OUTCOMES,
  materialLibrary,
  parseQuantity,
  NO_MOTION,
  smallMotion,
} from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import type { StaticCriteria } from "../src/model"
import {
  VERDICT_WORD,
  type VerdictInput,
  verdictCriteria,
  verdictOf,
  verdictTitle,
} from "../src/verdict"

type State = "unset" | "pass" | "fail"

const LIMIT = Result.getOrThrow(parseQuantity("3 mm", "length"))
const AL = materialLibrary["al-6061-t6"]
const NO_SF = "No trusted peak stress: every hot spot is a singularity."

/** A verdict input from the old flat fields: criteria as the study holds them. */
const verdictInput = (i: {
  minSf: number | null
  target: number | null
  displacement: number
  maxDisplacement: StaticCriteria["maxDisplacement"]
}): VerdictInput => ({
  criteria: { targetSafetyFactor: i.target, maxDisplacement: i.maxDisplacement },
  minSf: i.minSf,
  displacement: i.displacement,
  peakVonMises: i.minSf === null || AL.yield === null ? null : AL.yield / i.minSf,
  material: AL,
  motion: smallMotion(i.displacement, 78),
})

/** Every combination of the two criteria, plus a part that yields and one without a safety factor. */
const cases = (): { sf: State; disp: State; input: VerdictInput }[] => {
  const out: { sf: State; disp: State; input: VerdictInput }[] = []
  for (const sf of ["unset", "pass", "fail"] as const) {
    for (const disp of ["unset", "pass", "fail"] as const) {
      for (const minSf of sf === "fail" ? [1.36, 0.8] : sf === "pass" ? [3.2] : [3.2, 0.8]) {
        out.push({
          sf,
          disp,
          input: verdictInput({
            minSf,
            target: sf === "unset" ? null : 2,
            displacement: disp === "fail" ? 4.94 : 0.18,
            maxDisplacement: disp === "unset" ? null : LIMIT,
          }),
        })
      }
    }
  }
  return out
}

/** The clause that names failures: up to the first sentence end. */
const failureClause = (headline: string): string => headline.split(". ")[0] ?? ""

describe("verdict headline", () => {
  it("names every failing criterion and calls no passing one a failure", () => {
    for (const { sf, disp, input } of cases()) {
      const v = verdictOf(input)
      const clause = failureClause(v.headline)
      const failing = v.outcome === "fails" || v.outcome === "yields"
      const where = `${sf}/${disp} sf=${input.minSf}: ${v.headline}`
      if (sf === "fail") expect(clause, where).toContain(`safety factor ${input.minSf?.toFixed(2)}`)
      if (disp === "fail")
        expect(clause, where).toContain("displacement 4.94 mm against a 3 mm limit")
      if (sf === "fail" || disp === "fail") expect(failing, where).toBe(true)
      if (failing) {
        if (sf === "pass") expect(clause, where).not.toContain("safety factor")
        if (disp === "pass") expect(clause, where).not.toContain("displacement")
      }
      expect(VERDICT_OUTCOMES, where).toContain(v.outcome)
      expect(v.pass, where).toBe(v.outcome === "holds" ? true : failing ? false : null)
    }
  })

  it("puts the worst failure first, with one verb", () => {
    // Worst = furthest past its limit: 4.94 / 3 = 1.65x the displacement limit is worse than
    // needing 2 / 1.36 = 1.47x the strength.
    expect(
      verdictOf(
        verdictInput({
          minSf: 1.36,
          target: 2,
          displacement: 4.94,
          maxDisplacement: LIMIT,
        }),
      ).headline,
    ).toBe(
      "Fails: displacement 4.94 mm against a 3 mm limit, and safety factor 1.36 against a target of 2.",
    )
    expect(
      verdictOf(
        verdictInput({
          minSf: 1.2,
          target: 2,
          displacement: 3.3,
          maxDisplacement: LIMIT,
        }),
      ).headline,
    ).toBe(
      "Fails: safety factor 1.20 against a target of 2, and displacement 3.3 mm against a 3 mm limit.",
    )
  })

  it("names only displacement when it is the only failure", () => {
    const v = verdictOf(
      verdictInput({
        minSf: 3.2,
        target: 2,
        displacement: 4.94,
        maxDisplacement: LIMIT,
      }),
    )
    expect(v.outcome).toBe("fails")
    expect(v.headline).toBe("Fails: displacement 4.94 mm against a 3 mm limit.")
  })

  it("says Yields when the safety factor is below 1, target or not", () => {
    const v = verdictOf(
      verdictInput({
        minSf: 0.8,
        target: null,
        displacement: 0.1,
        maxDisplacement: null,
      }),
    )
    expect(v).toMatchObject({ outcome: "yields", pass: false })
    expect(v.headline).toBe("Yields: safety factor 0.80, below 1.")
  })

  it("is unchecked without a safety factor, naming why and any criterion that passed", () => {
    const v = verdictOf(
      verdictInput({
        minSf: null,
        target: 2,
        displacement: 0.18,
        maxDisplacement: LIMIT,
      }),
    )
    expect(v).toMatchObject({ outcome: "unchecked", pass: null })
    expect(v.headline).toBe(`${NO_SF} Displacement 0.18 mm within a 3 mm limit.`)
    expect(
      verdictOf(
        verdictInput({
          minSf: null,
          target: 2,
          displacement: 4.94,
          maxDisplacement: LIMIT,
        }),
      ),
    ).toMatchObject({
      outcome: "fails",
      headline: "Fails: displacement 4.94 mm against a 3 mm limit.",
    })
  })

  // A modulus typed in MPa for GPa leaves the stress as it was and moves the part 1000 times further.
  it("does not say a part holds when it moves further than a linear analysis can follow", () => {
    const typo = verdictInput({ minSf: 3.38, target: 2, displacement: 218, maxDisplacement: null })
    const v = verdictOf(typo)
    expect(v).toMatchObject({ outcome: "unchecked", pass: null })
    expect(v.headline).toBe(
      "No verdict: the part moves 279 % of its size, further than a linear analysis can follow.",
    )
    expect(verdictTitle(v.outcome, verdictCriteria(typo), v.motion)).toBe("Moves too far to judge")
    expect(verdictOf({ ...typo, motion: { kind: "large" } }).outcome).toBe("holds")
    expect(verdictOf({ ...typo, motion: smallMotion(7, 78) }).outcome).toBe("holds")
    expect(verdictOf({ ...typo, minSf: 1.36 }).outcome).toBe("fails")
  })

  it("never uses the retired words", () => {
    for (const { input } of cases()) {
      expect(verdictOf(input).headline).not.toMatch(/Below target|but below target/)
    }
  })
})

// UI audit #8: the card's headline was the full sentence ("Last result: Fails: displacement 4.94 mm
// against a 3 mm limit, and …"): long, two colons, numbers the paragraph below repeats. The card
// leads with a short title instead: the verb and what it is judged on, no numbers, no colon.
describe("verdict title", () => {
  it("names what fails, worst first, and never carries a colon or a number", () => {
    for (const { input } of cases()) {
      const v = verdictOf(input)
      const t = verdictTitle(v.outcome, verdictCriteria(input), v.motion)
      expect(t, v.headline).not.toMatch(/[:\d]/)
      const word = VERDICT_WORD[v.outcome]
      if (word !== null) expect(t.startsWith(word), t).toBe(true)
    }
  })
  it("reads as one short line", () => {
    const both = verdictInput({
      minSf: 1.36,
      target: 2,
      displacement: 4.94,
      maxDisplacement: LIMIT,
    })
    expect(verdictTitle("fails", verdictCriteria(both), both.motion)).toBe(
      "Fails on displacement and safety factor",
    )
    const holds = verdictInput({ minSf: 3.2, target: 2, displacement: 0.18, maxDisplacement: null })
    expect(verdictTitle("holds", verdictCriteria(holds), holds.motion)).toBe("Holds")
    expect(verdictTitle("unchecked", [], NO_MOTION)).toBe("No pass/fail criteria set")
    expect(verdictTitle("refused", [], null)).toBe("No result")
  })
})
