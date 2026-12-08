import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type CitedProperty,
  type LibraryMaterial,
  MATERIAL_IDS,
  type MaterialFamily,
  type Megapascals,
  cyclesToFailure,
  inUnits,
  MATERIAL_FAMILIES,
  isMaterialId,
  materialLibrary,
  parseQuantity,
  searchMaterials,
} from "../src/index"

const LIBRARY: readonly LibraryMaterial[] = MATERIAL_IDS.map((id) => materialLibrary[id])

interface Range {
  readonly min: number
  readonly max: number
}

/**
 * What each family's room-temperature values can physically be, in display units (GPa, g/cm³,
 * 1e-6/K, W/(m·K)). Wide enough for every grade and temper, narrow enough to catch a unit slip
 * (psi for ksi, kg/m³ for g/cm³, /°F for /K) or a value pasted into the wrong row.
 */
const RANGES: Readonly<
  Record<
    MaterialFamily,
    {
      readonly E: Range
      readonly density: Range
      readonly expansion: Range
      readonly conductivity: Range
    }
  >
> = {
  Aluminium: {
    E: { min: 66, max: 75 },
    density: { min: 2.6, max: 2.9 },
    expansion: { min: 20, max: 25 },
    conductivity: { min: 100, max: 240 },
  },
  Magnesium: {
    E: { min: 40, max: 48 },
    density: { min: 1.7, max: 1.9 },
    expansion: { min: 24, max: 29 },
    conductivity: { min: 60, max: 140 },
  },
  // Maraging steel is the outlier: E 183 GPa, α 8.8e-6/K, k 25 W/(m·K).
  Steel: {
    E: { min: 180, max: 215 },
    density: { min: 7.75, max: 7.95 },
    expansion: { min: 8.5, max: 14 },
    conductivity: { min: 20, max: 65 },
  },
  "Stainless steel": {
    E: { min: 185, max: 205 },
    density: { min: 7.7, max: 8.1 },
    expansion: { min: 9.5, max: 18 },
    conductivity: { min: 12, max: 25 },
  },
  // Unalloyed titanium conducts heat about three times as well as Ti-6Al-4V.
  Titanium: {
    E: { min: 100, max: 120 },
    density: { min: 4.4, max: 4.55 },
    expansion: { min: 8, max: 10 },
    conductivity: { min: 5, max: 25 },
  },
  "Nickel alloy": {
    E: { min: 195, max: 215 },
    density: { min: 8.1, max: 8.6 },
    expansion: { min: 11, max: 14.5 },
    conductivity: { min: 8, max: 16 },
  },
  "Cast iron": {
    E: { min: 60, max: 180 },
    density: { min: 6.8, max: 7.4 },
    expansion: { min: 9, max: 13 },
    conductivity: { min: 25, max: 60 },
  },
  // Aluminium bronzes are light (7.5 g/cm³) and bronzes conduct far less than copper.
  "Copper alloy": {
    E: { min: 90, max: 135 },
    density: { min: 7.4, max: 9.0 },
    expansion: { min: 16, max: 21 },
    conductivity: { min: 30, max: 400 },
  },
  "Printed plastic": {
    E: { min: 0.8, max: 4.5 },
    density: { min: 0.9, max: 1.5 },
    expansion: { min: 40, max: 150 },
    conductivity: { min: 0.1, max: 0.5 },
  },
}

const within = (value: number, r: Range): boolean => value >= r.min && value <= r.max

const CITED: readonly CitedProperty[] = [
  "E",
  "nu",
  "density",
  "yield",
  "ultimate",
  "thermalExpansion",
  "thermalConductivity",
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
      const r = RANGES[m.family]
      expect(within(m.E / 1e3, r.E), `${m.id} E ${m.E / 1e3} GPa`).toBe(true)
      expect(within(m.density * 1e9, r.density), `${m.id} density`).toBe(true)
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
