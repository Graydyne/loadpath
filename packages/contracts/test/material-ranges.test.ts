import { describe, expect, it } from "vitest"
import {
  SLIPS,
  type Slip,
  type SlipQuantity,
  inUnits,
  slipFactor,
  slipReading,
  slipSentence,
  slipsWords,
} from "../src/index"

const factors = (fit: ReturnType<typeof slipFactor>): readonly number[] =>
  fit.kind === "none" ? [] : fit.kind === "one" ? [fit.slip.factor] : fit.slips.map((s) => s.factor)

describe("slipFactor", () => {
  it("finds each slip of the table, alone, when only it brings the value into range", () => {
    // One case per row of spec 51's factor table: a value that only that factor explains.
    const cases: readonly [SlipQuantity, number, { min: number; max: number }, number][] = [
      ["stress", 68.9, { min: 60e3, max: 80e3 }, 1000],
      ["stress", 68.9e3, { min: 50, max: 80 }, 1 / 1000],
      ["stress", 29000, { min: 180e3, max: 215e3 }, 6.894757293168361],
      ["stress", 1379, { min: 180, max: 215 }, 1 / 6.894757293168361],
      ["stress", 69e9, { min: 60e3, max: 80e3 }, 1e-6],
      ["density", 7.85, { min: 7000, max: 8000 }, 1000],
      ["density", 2700, { min: 2, max: 3 }, 1 / 1000],
      ["density", 0.284, { min: 7, max: 8.5 }, 27.67990471],
      ["length", 0.15, { min: 100, max: 200 }, 1000],
      ["length", 150_000, { min: 100, max: 200 }, 1 / 1000],
      ["length", 5, { min: 100, max: 200 }, 25.4],
      ["length", 3810, { min: 100, max: 200 }, 1 / 25.4],
      ["length", 15, { min: 100, max: 200 }, 10],
      ["length", 1500, { min: 100, max: 200 }, 1 / 10],
      ["acceleration", 9.81, { min: 9000, max: 10000 }, 1000],
      ["acceleration", 9.81e6, { min: 9000, max: 10000 }, 1 / 1000],
      ["force", 0.1, { min: 50, max: 500 }, 1000],
      ["force", 100_000, { min: 50, max: 500 }, 1 / 1000],
    ]
    for (const [quantity, value, range, factor] of cases) {
      const fit = slipFactor(value, range, quantity)
      expect(fit.kind, `${quantity} ${value}`).toBe("one")
      expect(factors(fit)[0], `${quantity} ${value}`).toBeCloseTo(factor, 9)
    }
  })

  it("lists every fitting slip when several explain the value, so none is guessed", () => {
    const fit = slipFactor(0.18, { min: 1, max: 20_000 }, "length")
    expect(fit.kind).toBe("several")
    expect(factors(fit)).toEqual([1000, 25.4, 10])
    if (fit.kind === "several")
      expect(slipsWords(fit.slips)).toBe("1,000× or 25.4× or 10× too small")
  })

  it("names no slip when none brings the value into range", () => {
    expect(slipFactor(5, { min: 1e9, max: 2e9 }, "force").kind).toBe("none")
  })

  it("takes a test of the corrected value as well as a range", () => {
    expect(factors(slipFactor(2, (v) => v > 1000 && v < 3000, "force"))).toEqual([1000])
  })

  it("tries only the slips of the quantity's own table", () => {
    for (const q of ["stress", "density", "length", "acceleration", "force"] as const)
      for (const s of SLIPS[q]) expect(s.factor > 0 && s.factor !== 1, `${q} ${s.means}`).toBe(true)
  })
})

const slipOf = (quantity: SlipQuantity, factor: number): Slip => {
  const slip = SLIPS[quantity].find((s) => Math.abs(s.factor / factor - 1) < 1e-3)
  if (slip === undefined) throw new Error(`no ${quantity} slip of ${factor}`)
  return slip
}
const G_CM3_FOR_KG_M3 = slipOf("density", 1 / 1000)
const KSI_AS_MPA = slipOf("stress", 6.894757)

describe("slip words", () => {
  it("reads the typed digits in the unit the slip means", () => {
    const density = inUnits("density", 2700e-9)
    const reading = slipReading("2700 g/cm^3", density, "density", G_CM3_FOR_KG_M3)
    expect(reading.text).toBe("2700 kg/m^3")
    expect(reading.words).toBe("2,700 kg/m³ (2.7 g/cm³)")
    expect(
      slipSentence("2700 g/cm^3", density, "density", {
        kind: "one",
        slip: G_CM3_FOR_KG_M3,
      }),
    ).toBe("2,700 g/cm³ looks like 2,700 kg/m³ (2.7 g/cm³).")
  })

  it("names ksi for a value 6.895 times too small", () => {
    const reading = slipReading("29000 MPa", 29000, "stress", KSI_AS_MPA)
    expect(reading.text).toBe("29000 ksi")
    expect(reading.words).toBe("29,000 ksi (199.9 GPa)")
  })
})
