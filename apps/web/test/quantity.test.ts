import { describe, expect, it } from "vitest"
import { DIMENSION_NAMES, dimensionExample } from "@loadpath/contracts"
import { parseField } from "../src/lib/quantity"

const FORCE = { dimension: "force-or-mass", sign: "positive" } as const

describe("parseField", () => {
  it("accepts what load.add accepts, with the internal value for display", () => {
    const f = parseField("1 kN", FORCE)
    expect(f).toMatchObject({ ok: true, text: "1 kN", internal: "1,000 N" })
    // A mass is taken as its weight, exactly as the server does.
    expect(parseField("5 kg", FORCE)).toMatchObject({ ok: true, internal: "49.03 N" })
    expect(parseField("50 psi", { dimension: "pressure", sign: "positive" }).ok).toBe(true)
  })

  // The density echo read "= 0.0000000027 t/mm³": the solver's unit, which no person types or
  // reads. The echo is in the unit the app shows each quantity in.
  it("echoes in the unit people read, never the solver's", () => {
    const density = { dimension: "density", sign: "positive" } as const
    expect(parseField("2700 kg/m^3", density)).toMatchObject({ ok: true, internal: "2.7 g/cm³" })
    expect(parseField("2.7 g/cm^3", density)).toMatchObject({ ok: true, internal: "2.7 g/cm³" })
    const gravity = { dimension: "acceleration", sign: "any" } as const
    expect(parseField("1 g", gravity)).toMatchObject({ ok: true, internal: "9.807 m/s²" })
    for (const dimension of DIMENSION_NAMES) {
      const r = parseField(dimensionExample(dimension), { dimension, sign: "any" })
      expect(r.ok && r.internal, dimension).not.toMatch(/t\/mm|mm\/s|mW/)
    }
  })

  it("offers the unit for a bare number instead of guessing it", () => {
    const r = parseField("500", FORCE)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error._tag).toBe("UnitMissing")
      expect(r.suggestion).toBe("500 N")
    }
  })

  it("names the expected dimension when the unit is wrong", () => {
    const r = parseField("5 mm", FORCE)
    expect(!r.ok && r.error._tag).toBe("UnitWrongDimension")
    expect(!r.ok && r.suggestion).toBeNull()
  })

  it("suggests the magnitude for a negative value where only positive is allowed", () => {
    const r = parseField("-500 N", FORCE)
    expect(!r.ok && r.error._tag).toBe("QuantityOutOfRange")
    expect(!r.ok && r.suggestion).toBe("500 N")
  })

  // The field showed the agent's error in four lines: 'Unknown unit "Nm" in "500 Nm"; expected a
  // force or a mass. Use one of: N, kN, mN, lbf, kip, kgf, t, kg, g, lb, oz. Example: "500 N".'
  describe("its one-line message for people", () => {
    it("names a unit of another quantity and what the field needs", () => {
      const r = parseField("500 Nm", FORCE)
      expect(!r.ok && r.say).toBe("Nm is a moment; this needs a force.")
    })
    it("says an unknown unit isn't one and offers the example's unit", () => {
      const r = parseField("500 qq", FORCE)
      expect(!r.ok && r.say).toBe('"qq" isn\'t a force unit.')
      expect(!r.ok && r.suggestion).toBe("500 N")
    })
    it("never lists every unit", () => {
      for (const input of ["500", "abc", "500 Nm", "5 mm", "-5 N", "500 qq"]) {
        const r = parseField(input, FORCE)
        expect(!r.ok && r.say).not.toMatch(/,.*,/)
        expect(!r.ok && r.say).not.toMatch(/\n/)
      }
    })
  })

  // Engineers split totals: 1200 N over four bolts. The field works it out with the commands' own
  // parser and sends the result, so the history reads "300 N".
  describe("arithmetic", () => {
    it("sends the result and echoes it", () => {
      expect(parseField("1200 N / 4", FORCE)).toMatchObject({
        ok: true,
        text: "300 N",
        worked: true,
      })
      expect(parseField("2 kN + 300 N", FORCE)).toMatchObject({ ok: true, text: "2.3 kN" })
      expect(parseField("300 N", FORCE)).toMatchObject({ ok: true, worked: false })
    })
    it("names a term of the wrong quantity in one line", () => {
      const r = parseField("2 kN + 3 mm", FORCE)
      expect(!r.ok && r.say).toBe("3 mm is a length; this needs a force.")
    })
    it("refuses dividing by zero in plain words", () => {
      const r = parseField("1200 N / 0", FORCE)
      expect(!r.ok && r.say).toBe("It divides by zero.")
    })
  })
})
