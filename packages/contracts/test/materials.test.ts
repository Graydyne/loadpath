import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type CitedProperty,
  type LibraryMaterial,
  MATERIAL_IDS,
  FAMILY_RANGES,
  type Megapascals,
  cyclesToFailure,
  inUnits,
  MATERIAL_FAMILIES,
  isMaterialId,
  materialLibrary,
  parseQuantity,
  SPECIFIC_HEAT_BOUNDS,
  searchMaterials,
  within,
} from "../src/index"

const LIBRARY: readonly LibraryMaterial[] = MATERIAL_IDS.map((id) => materialLibrary[id])

const CITED: readonly CitedProperty[] = [
  "E",
  "nu",
  "density",
  "yield",
  "ultimate",
  "thermalExpansion",
  "thermalConductivity",
  "specificHeat",
]

/**
 * Materials whose thermal values have no public primary source yet. Each is left out (null, with
 * the reason in its citation) rather than guessed; adding to this list should be a deliberate act.
 */
const THERMAL_GAPS: readonly string[] = [
  "al-5456-h321",
  "al-6061-t4",
  "stainless-15-5-h1025",
  "cast-iron-gray-30",
  "cast-iron-gray-40",
  "pla",
  "petg",
  "abs",
  "nylon-pa12",
]

/** Materials with no public primary source for specific heat; each says why in its citation. */
const SPECIFIC_HEAT_GAPS: readonly string[] = [
  "al-6063-t6",
  "steel-maraging-250",
  "mg-zk60a-t5",
  "stainless-15-5-h1025",
  "cast-iron-gray-30",
  "cast-iron-gray-40",
  "pla",
  "petg",
  "abs",
  "nylon-pa12",
]

const specificHeatBound = (family: string) =>
  SPECIFIC_HEAT_BOUNDS[family === "Printed plastic" ? "plastic" : "metal"]

const ids = (q: string) => searchMaterials(q).map((m) => m.id)

const ksi = (n: number): Megapascals => {
  const r = parseQuantity(`${n} ksi`, "pressure")
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success.value
}

describe("material library", () => {
  it("covers the materials design engineers use", () => {
    const families = new Set(LIBRARY.map((m) => m.family))
    for (const f of MATERIAL_FAMILIES) expect(families, f).toContain(f)
    for (const q of [
      "2024",
      "5052",
      "6061",
      "6063",
      "7075",
      "304",
      "316",
      "17-4PH",
      "Ti-6Al-4V",
      "gray iron",
      "ductile iron",
      "brass",
      "ABS",
      "PA12",
      "PLA",
      "PETG",
      "2219",
      "5083",
      "A356",
      "AZ31B",
      "ZK60A",
      "A572",
      "A500",
      "4340",
      "maraging",
      "2205",
      "410",
      "15-5",
      "grade 2",
      "718",
      "625",
      "C93200",
      "aluminium bronze",
      "phosphor bronze",
    ])
      expect(searchMaterials(q).length, q).toBeGreaterThan(0)
  })

  it("keeps the ids saved studies already use", () => {
    for (const id of [
      "al-6061-t6",
      "al-7075-t6",
      "steel-1018",
      "steel-a36",
      "stainless-304",
      "ti-6al-4v",
      "abs",
      "pla",
      "petg",
      "nylon-pa12",
    ])
      expect(isMaterialId(id), id).toBe(true)
  })

  it("cites every value: a known source and a place in it", () => {
    for (const m of LIBRARY) {
      for (const p of CITED) {
        const c = m.citations[p]
        const value = p === "nu" ? m.nu : m[p]
        // A value has a source; a left-out value has no source and a reason.
        expect(c.source === null, `${m.id}.${p}`).toBe(value === null)
        if (c.source !== null) expect(c.source.title.length, `${m.id}.${p}`).toBeGreaterThan(20)
        expect(c.at.trim().length, `${m.id}.${p}`).toBeGreaterThan(3)
      }
      if (m.fatigue !== undefined) expect(m.fatigueCitation, m.id).not.toBeNull()
      expect(m.source.length, m.id).toBeGreaterThan(10)
    }
  })

  it("has every value finite, positive and labelled minimum or typical", () => {
    for (const m of LIBRARY) {
      for (const v of [m.E, m.density, m.ultimate, m.thermalExpansion, m.thermalConductivity])
        if (v !== null) expect(Number.isFinite(v) && v > 0, m.id).toBe(true)
      expect(m.nu, m.id).toBeGreaterThan(0)
      expect(m.nu, m.id).toBeLessThan(0.5)
      expect(["minimum", "typical"], m.id).toContain(m.ultimateBasis)
      if (m.yield === null) expect(m.yieldBasis, m.id).toBeNull()
      else expect(["minimum", "typical"], m.id).toContain(m.yieldBasis)
    }
  })

  it("keeps values within physical ranges for each family", () => {
    for (const m of LIBRARY) {
      const r = FAMILY_RANGES[m.family]
      expect(within(m.E / 1e3, r.E), `${m.id} E ${m.E / 1e3} GPa`).toBe(true)
      expect(within(m.density * 1e9, r.density), `${m.id} density`).toBe(true)
      expect(within(m.nu, r.nu), `${m.id} nu ${m.nu}`).toBe(true)
      if (m.thermalExpansion !== null)
        expect(within(m.thermalExpansion * 1e6, r.expansion), `${m.id} expansion`).toBe(true)
      if (m.thermalConductivity !== null)
        expect(within(m.thermalConductivity, r.conductivity), `${m.id} conductivity`).toBe(true)
    }
  })

  it("has thermal values for every material outside the listed gaps", () => {
    const missing = LIBRARY.filter(
      (m) => m.thermalExpansion === null || m.thermalConductivity === null,
    ).map((m) => m.id)
    expect(missing.toSorted()).toEqual([...THERMAL_GAPS].toSorted())
  })

  it("keeps every specific heat plausible for its family, so a unit slip fails", () => {
    for (const m of LIBRARY) {
      if (m.specificHeat === null) continue
      const jPerKgK = m.specificHeat / 1e6
      expect(within(jPerKgK, specificHeatBound(m.family)), `${m.id} ${jPerKgK} J/(kg·K)`).toBe(true)
      expect(
        within(jPerKgK, FAMILY_RANGES[m.family].specificHeat),
        `${m.id} ${jPerKgK} J/(kg·K)`,
      ).toBe(true)
    }
  })

  it("has a specific heat for every material outside the listed gaps", () => {
    const missing = LIBRARY.filter((m) => m.specificHeat === null).map((m) => m.id)
    expect(missing.toSorted()).toEqual([...SPECIFIC_HEAT_GAPS].toSorted())
  })

  it("says what temperature every material's thermal values hold at", () => {
    for (const m of LIBRARY) {
      // Between −50 °C and 100 °C: a room-temperature value, never a hot or cryogenic one.
      expect(m.thermalReference, m.id).toBeGreaterThan(-50)
      expect(m.thermalReference, m.id).toBeLessThan(100)
      expect(m.citations.thermalReference.at.trim().length, m.id).toBeGreaterThan(3)
    }
  })

  it("never has a yield above the ultimate strength", () => {
    for (const m of LIBRARY)
      if (m.yield !== null) expect(m.yield, m.id).toBeLessThanOrEqual(m.ultimate)
  })

  it("flags printed plastics so verdicts can warn about layer weakness", () => {
    for (const m of LIBRARY) expect(m.printed, m.id).toBe(m.family === "Printed plastic")
  })

  it("gives every material a unique name", () => {
    const names = LIBRARY.map((m) => m.name.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
  })

  it("converts source units into internal units", () => {
    const al = materialLibrary["al-6061-t6"]
    expect(al.E).toBeCloseTo(9.9 * 6894.757293168361, 6)
    expect(al.yield).toBeCloseTo(35 * 6.894757293168361, 9)
    expect(al.density).toBeCloseTo(0.098 * 2.767990471e-8, 15)
    expect(al.thermalExpansion).toBeCloseTo(12.7e-6 * 1.8, 12)
    expect(al.thermalConductivity).toBeCloseTo(90 * 1.730734666, 6)
  })
})

describe("searchMaterials", () => {
  it("finds alloys by designation, with or without punctuation", () => {
    expect(ids("6061")).toEqual(["al-6061-t6", "al-6061-t4"])
    expect(ids("7075")).toEqual(expect.arrayContaining(["al-7075-t6", "al-7075-t651"]))
    expect(ids("ti64")).toEqual(["ti-6al-4v", "ti-6al-4v-sta"])
    expect(ids("Ti-6Al-4V annealed")).toEqual(["ti-6al-4v"])
    expect(ids("6061-T6")).toEqual(["al-6061-t6"])
  })

  it("needs every word to match, in any case and spelling", () => {
    expect(ids("STAINLESS 316")).toEqual(["stainless-316"])
    expect(ids("aluminum 2024")).toEqual(expect.arrayContaining(["al-2024-t3", "al-2024-t351"]))
    expect(ids("aluminium")).toEqual(ids("aluminum"))
    expect(ids("aluminium steel")).toEqual([])
  })

  it("matches word starts, not fragments inside words", () => {
    expect(ids("tee")).toEqual([])
    expect(ids("60")).toEqual(expect.arrayContaining(["al-6061-t6", "al-6063-t6"]))
  })

  it("keeps to whole-word matches when there are any, so PLA is not an aluminium plate", () => {
    // "pla" starts "plate" and "plastic"; material_search's first id is what an agent assigns.
    expect(ids("PLA")).toEqual(["pla"])
    expect(ids("al")[0]).toMatch(/^al-/)
    expect(ids("al").every((id) => id.startsWith("al-"))).toBe(true)
    expect(ids("alum")).toEqual(ids("aluminium"))
  })

  it("finds a material by the trade name it is known by, though the name never shows it", () => {
    expect(ids("inconel 718")).toEqual(["nickel-718"])
    expect(materialLibrary["nickel-718"].name).not.toMatch(/inconel/i)
    expect(ids("15-5PH")).toEqual(["stainless-15-5-h1025"])
  })

  it("separates bronzes from brasses", () => {
    expect(ids("bronze").every((id) => id.startsWith("bronze-"))).toBe(true)
    expect(ids("brass")).not.toContain("bronze-c93200")
  })

  it("returns the whole library for an empty query", () => {
    expect(searchMaterials("  ")).toHaveLength(MATERIAL_IDS.length)
  })
})

describe("fatigue curves", () => {
  it("predicts the same life as the source's equation in its own units", () => {
    const m = materialLibrary["al-7075-t6"]
    const curve = m.fatigue?.curve
    if (curve === undefined) throw new Error("7075-T6 has a published S-N curve")
    // MIL-HDBK-5J Figure 3.7.6.1.8(a): log N = 18.22 − 7.77·log(Seq − 10.15), Seq = Smax(1 − R)^0.62, ksi.
    const smax = 40
    const r = 0.1
    const expected = 10 ** (18.22 - 7.77 * Math.log10(smax * (1 - r) ** 0.62 - 10.15))
    const got = cyclesToFailure(curve, { maxStress: ksi(smax), stressRatio: r })
    expect(got).not.toBeNull()
    expect(Math.log10(got ?? 0)).toBeCloseTo(Math.log10(expected), 9)
  })

  it("predicts no failure below the curve's threshold", () => {
    const curve = materialLibrary["al-7075-t6"].fatigue?.curve
    if (curve === undefined) throw new Error("7075-T6 has a published S-N curve")
    expect(cyclesToFailure(curve, { maxStress: ksi(8), stressRatio: 0 })).toBeNull()
  })

  it("answers a fully reversed curve only for fully reversed cycles", () => {
    const curve = materialLibrary["ti-6al-4v"].fatigue?.curve
    if (curve === undefined) throw new Error("Ti-6Al-4V has a published S-N curve")
    expect(cyclesToFailure(curve, { maxStress: ksi(80), stressRatio: -1 })).toBeGreaterThan(1e4)
    expect(cyclesToFailure(curve, { maxStress: ksi(80), stressRatio: 0 })).toBeNull()
  })

  it("shortens life as stress rises, for every curve", () => {
    for (const m of LIBRARY) {
      const curve = m.fatigue?.curve
      if (curve === undefined) continue
      const r = curve.kind === "fully-reversed" ? -1 : 0
      const at = (s: number) =>
        cyclesToFailure(curve, {
          maxStress: inUnits("pressure", m.ultimate * s),
          stressRatio: r,
        }) ?? Number.POSITIVE_INFINITY
      expect(at(0.9), m.id).toBeLessThan(at(0.6))
    }
  })
})

describe("the data behind each handbook S-N fit", () => {
  // Read off each figure of MIL-HDBK-5J (31 January 2003, Distribution Statement A): the cycles
  // the best-fit curves are drawn over, rounded inward, and the stress ratios in the legend.
  const READINGS = {
    "al-2024-t3": { figure: "3.2.3.1.8(e)", cycles: [5e3, 1e7], ratios: [-1, 0.5] },
    "al-6061-t6": { figure: "3.6.2.2.8", cycles: [2e3, 1e8], ratios: [-1, 0.5] },
    "al-7075-t6": { figure: "3.7.6.1.8(a)", cycles: [3e3, 1e8], ratios: [-1, 0.5] },
    "al-7075-t651": { figure: "3.7.6.1.8(a)", cycles: [3e3, 1e8], ratios: [-1, 0.5] },
    // 7075-T7351 has no curve: the handbook's 7075 figures are of T6 specimens.
    "ti-6al-4v": { figure: "5.4.1.1.8(a)", cycles: [1e4, 4e6], ratios: null },
    "steel-4130-n": { figure: "2.3.1.2.8(a)", cycles: [5e4, 3e6], ratios: [-0.6, 0.02] },
    "steel-4340-qt": { figure: "2.3.1.3.8(c)", cycles: [2e4, 1e7], ratios: [-1, 0] },
    "stainless-17-4ph-h900": { figure: "2.6.9.1.8(a)", cycles: [1e4, 1e6], ratios: [-1, 0.1] },
  } as const

  it("records every library curve's range, with the figure it was read from", () => {
    const withCurves = MATERIAL_IDS.filter((id) => materialLibrary[id].fatigue !== undefined)
    expect(withCurves.toSorted()).toEqual(Object.keys(READINGS).toSorted())
    const readings: Readonly<
      Record<
        string,
        { figure: string; cycles: readonly number[]; ratios: readonly number[] | null }
      >
    > = READINGS
    for (const id of withCurves) {
      const m = materialLibrary[id]
      const r = readings[id]
      if (r === undefined) throw new Error(`${id} has no reading`)
      const curve = m.fatigue?.curve
      expect(m.fatigueCitation?.at, id).toContain(`Figure ${r.figure}`)
      expect([curve?.range.from, curve?.range.to], id).toEqual(r.cycles)
      expect(
        curve?.kind === "equivalent-stress" ? [curve.ratios.min, curve.ratios.max] : null,
        id,
      ).toEqual(r.ratios)
    }
  })

  it("keeps every range inside the figures' axes, 10³ to 10⁹ cycles", () => {
    for (const m of LIBRARY) {
      const range = m.fatigue?.curve.range
      if (range === undefined) continue
      expect(range.from, m.id).toBeGreaterThanOrEqual(1e3)
      expect(range.to, m.id).toBeLessThanOrEqual(1e9)
      expect(range.from, m.id).toBeLessThan(range.to)
    }
  })
})
