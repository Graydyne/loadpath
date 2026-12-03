import { describe, expect, it } from "vitest"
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

  it("offers the unit for a bare number instead of guessing it", () => {
    const r = parseField("500", FORCE)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe("UnitMissing")
      expect(r.suggestion).toBe("500 N")
    }
  })

  it("names the expected dimension when the unit is wrong", () => {
    const r = parseField("5 mm", FORCE)
    expect(!r.ok && r.error.code).toBe("UnitWrongDimension")
    expect(!r.ok && r.suggestion).toBeNull()
  })

  it("suggests the magnitude for a negative value where only positive is allowed", () => {
    const r = parseField("-500 N", FORCE)
    expect(!r.ok && r.error.code).toBe("QuantityOutOfRange")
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
})
