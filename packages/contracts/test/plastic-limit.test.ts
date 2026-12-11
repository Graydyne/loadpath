import { describe, expect, it } from "vitest"
import {
  DEFAULT_PLASTIC_STRAIN_LIMIT,
  MATERIAL_IDS,
  materialLibrary,
  plasticLimitOf,
  plasticLimitSource,
  plasticLimitWords,
} from "../src/index"

/*
 * The plastic strain a run is judged against when the study sets none: the lower of 5% (EN
 * 1993-1-5 Annex C, a steel rule) and half the material's cited elongation at break; 5% when no
 * elongation is cited, said to be a steel default. A study's own limit always wins.
 */

describe("the default plastic-strain limit", () => {
  it("is half the elongation of a low-ductility alloy, naming the handbook table", () => {
    const limit = plasticLimitOf(null, materialLibrary["al-7075-t6"])
    expect(limit).toMatchObject({ from: "elongation", elongation: 0.08 })
    expect(limit.value).toBeCloseTo(0.04, 12)
    expect(plasticLimitWords(limit)).toBe("the 4% limit, half its elongation at break")
    expect(plasticLimitSource(limit)).toContain("MIL-HDBK-5J (2003), Table 3.7.6.0(b1), p. 3-371")
  })

  it("stays 5% for a ductile steel, citing EN 1993-1-5 and the elongation that allows it", () => {
    const limit = plasticLimitOf(null, materialLibrary["steel-a36"])
    expect(limit).toMatchObject({ from: "code", value: DEFAULT_PLASTIC_STRAIN_LIMIT })
    expect(plasticLimitWords(limit)).toBe("the 5% limit")
    expect(plasticLimitSource(limit)).toContain("EN 1993-1-5")
    expect(plasticLimitSource(limit)).toContain("ASTM A36")
  })

  it("is 5% said to come from steel when the elongation is not known", () => {
    const limit = plasticLimitOf(null, materialLibrary["steel-1025"])
    expect(limit).toEqual({
      from: "steelDefault",
      value: 0.05,
      material: "Steel AISI 1025 (annealed or normalized)",
    })
    expect(plasticLimitWords(limit)).toBe("the 5% default limit, taken from steel")
    expect(plasticLimitSource(limit)).toContain("not known")
    // A custom material with no elongation is the same.
    expect(plasticLimitOf(null, { name: "My steel" }).from).toBe("steelDefault")
  })

  it("gives way to the study's own limit, however ductile the material", () => {
    expect(plasticLimitOf(0.02, materialLibrary["al-7075-t6"])).toEqual({
      from: "study",
      value: 0.02,
    })
    expect(plasticLimitOf(0.08, materialLibrary["stainless-304"])).toEqual({
      from: "study",
      value: 0.08,
    })
  })
})

/** A library material's elongation at break, a fraction. */
const elongationOf = (id: keyof typeof materialLibrary) => materialLibrary[id].elongation?.value

describe("library elongations", () => {
  /** Rows whose source gives no elongation, each for its stated reason. */
  const WITHOUT = new Set(["steel-1025", "steel-a500-b", "cast-iron-gray-30", "cast-iron-gray-40"])

  it("are cited for every metal but the stated few, and never for a printed plastic", () => {
    for (const id of MATERIAL_IDS) {
      const m = materialLibrary[id]
      const expectOne = m.family !== "Printed plastic" && !WITHOUT.has(id)
      expect(m.elongation !== null, id).toBe(expectOne)
      expect(m.citations.elongation.source !== null, id).toBe(expectOne)
      if (m.elongation !== null) {
        expect(m.elongation.value, id).toBeGreaterThan(0)
        expect(m.elongation.value, id).toBeLessThan(0.7)
        expect(m.elongation.source, id).toContain(m.citations.elongation.at)
      }
    }
  })

  it("read the handbook's values for the alloys the limit matters most for", () => {
    expect(elongationOf("al-7075-t6")).toBeCloseTo(0.08, 12)
    expect(elongationOf("ti-6al-4v")).toBeCloseTo(0.08, 12)
    expect(elongationOf("steel-4340-180")).toBeCloseTo(0.03, 12)
    expect(elongationOf("stainless-304")).toBeCloseTo(0.4, 12)
    expect(elongationOf("al-356-t6")).toBeCloseTo(0.007, 12)
  })
})
