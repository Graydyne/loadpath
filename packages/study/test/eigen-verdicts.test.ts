import { parseQuantity } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { NO_KNOCKDOWN, bucklingVerdictOf, modalVerdictOf, modePairs } from "../src"

const hz = (text: string) => Result.getOrThrow(parseQuantity(text, "frequency"))
const band = (from: string, to: string) => ({ from: hz(from), to: hz(to) })
const modes = (first: number, ...rest: number[]) =>
  [{ frequency: first }, ...rest.map((frequency) => ({ frequency }))] as const

describe("frequency verdict", () => {
  it("is unchecked without a criterion, and offers one", () => {
    const v = modalVerdictOf({ criteria: { minFrequency: null, avoid: [] }, modes: modes(836) })
    expect(v).toMatchObject({ outcome: "unchecked", pass: null })
    expect(v.headline).toBe(
      "The first mode is 836 Hz. Set a minimum frequency or a band to avoid to judge it.",
    )
    expect(v.fix).toEqual({ cmd: "study.set", minFrequency: "418 Hz" })
  })

  it("holds when the first mode is above the minimum and no mode is in a band", () => {
    const v = modalVerdictOf({
      criteria: { minFrequency: hz("100 Hz"), avoid: [band("110 Hz", "130 Hz")] },
      modes: modes(212, 488),
    })
    expect(v.outcome).toBe("holds")
    expect(v.headline).toBe(
      "Holds: the first mode, 212 Hz, is above the 100 Hz minimum, and no mode is inside the band from 110 Hz to 130 Hz.",
    )
  })

  it("fails on every criterion it misses, worst first", () => {
    const v = modalVerdictOf({
      criteria: { minFrequency: hz("100 Hz"), avoid: [band("110 Hz", "130 Hz")] },
      modes: modes(90, 121),
    })
    expect(v).toMatchObject({ outcome: "fails", pass: false })
    // Mode 2 sits near the band's middle (severity 1.9), worse than 10% below the minimum (1.11).
    expect(v.headline).toBe(
      "Fails: mode 2, 121 Hz, is inside the band from 110 Hz to 130 Hz, and the first mode, 90 Hz, is below the 100 Hz minimum.",
    )
  })

  it("pairs modes within half a percent", () => {
    expect(modePairs([833.4, 833.8, 5001, 5001.1, 7425])).toEqual([2, 1, 4, 3, null])
  })
})

describe("buckling verdict", () => {
  const base = {
    criticalLoads: [{ name: "Force-1", value: "745 N" }],
    yieldFactor: null,
    motion: { kind: "small", share: 0.01 } as const,
  }

  it("buckles below 1 whatever the target, and names the load each must stay under", () => {
    const v = bucklingVerdictOf({ ...base, criteria: { minLoadFactor: null }, factor: 0.62 })
    expect(v).toMatchObject({ outcome: "buckles", pass: false })
    expect(v.headline).toBe("Buckles: at 0.62× the load. Force-1 must stay under 745 N.")
    expect(v.notes).toEqual([NO_KNOCKDOWN])
  })

  it("is unchecked without a target", () => {
    const v = bucklingVerdictOf({ ...base, criteria: { minLoadFactor: null }, factor: 6.91 })
    expect(v).toMatchObject({ outcome: "unchecked", pass: null })
    expect(v.headline).toBe("Buckles at 6.91× the load. Set a minimum load factor to judge it.")
    expect(v.fix).toEqual({ cmd: "study.set", minLoadFactor: 3 })
  })

  it("holds or fails against the target on the raw factor", () => {
    expect(
      bucklingVerdictOf({ ...base, criteria: { minLoadFactor: 3 }, factor: 3.2 }).headline,
    ).toBe("Holds: buckles at 3.20× the load, above the target of 3.")
    expect(
      bucklingVerdictOf({ ...base, criteria: { minLoadFactor: 3 }, factor: 2.1 }),
    ).toMatchObject({
      outcome: "fails",
      headline: "Fails: buckles at 2.10× the load, against a target of 3.",
    })
  })

  it("judges on yield when it comes first, and says so", () => {
    const v = bucklingVerdictOf({
      ...base,
      criteria: { minLoadFactor: 2 },
      factor: 2.4,
      yieldFactor: 1.6,
    })
    expect(v.headline).toBe("Fails: yields at 1.60× the load, against a target of 2.")
    expect(v.notes[1]).toBe(
      "It yields at 1.60× the load, before it buckles at 2.40×, so strength governs and the buckling factor is optimistic.",
    )
  })

  it("notes the interaction when yield and buckling are close", () => {
    const v = bucklingVerdictOf({
      ...base,
      criteria: { minLoadFactor: null },
      factor: 2,
      yieldFactor: 3,
    })
    expect(v.notes[1]).toBe(
      "Buckling and yielding interact here: expect failure near 1.20× the load (Merchant–Rankine estimate).",
    )
  })
})
