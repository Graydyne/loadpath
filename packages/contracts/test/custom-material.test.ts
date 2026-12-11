import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type CustomMaterialJson,
  MATERIAL_IDS,
  commandText,
  decodeCommand,
  formatNumber,
  implausibleMaterial,
  materialLibrary,
} from "../src/index"

/** A library row typed in as a custom material, with its own values. */
export const asCustom = (id: (typeof MATERIAL_IDS)[number]): CustomMaterialJson => {
  const m = materialLibrary[id]
  return {
    name: m.name,
    E: `${formatNumber(m.E, 6).replaceAll(",", "")} MPa`,
    nu: m.nu,
    density: `${formatNumber(m.density * 1e9, 6)} g/cm^3`,
    ...(m.yield === null ? {} : { yield: `${formatNumber(m.yield, 6).replaceAll(",", "")} MPa` }),
  }
}

const assign = (custom: Partial<CustomMaterialJson>) =>
  decodeCommand({
    cmd: "material.assign",
    custom: { name: "Steel", E: "200 GPa", nu: 0.3, density: "7.85 g/cm^3", ...custom },
  })

const refusal = (custom: Partial<CustomMaterialJson>) => {
  const r = assign(custom)
  if (Result.isSuccess(r)) throw new Error(`accepted ${JSON.stringify(custom)}`)
  return r.failure
}

describe("custom materials no solid can have", () => {
  it("refuses a density over 23 g/cm³ and names kg/m³ (M1)", () => {
    const e = refusal({ name: "Aluminium", E: "69 GPa", density: "2700 g/cm^3" })
    expect(e._tag).toBe("InvalidCommand")
    expect(e.message).toContain(
      "No solid is denser than about 23 g/cm³. 2,700 g/cm³ looks like 2,700 kg/m³ (2.7 g/cm³).",
    )
    expect(e.details).toMatchObject({ path: ["custom", "density"] })
    expect(e.fix).toContain('"2700 kg/m^3"')
  })

  it("refuses steel at 7850 g/cm³, naming 7.85 g/cm³", () => {
    expect(refusal({ density: "7850 g/cm^3" }).message).toContain("(7.85 g/cm³)")
  })

  it("refuses a density 1000 times too small, stiffer for its weight than any solid (M3)", () => {
    const e = refusal({ density: "7.85 kg/m^3" })
    expect(e.message).toContain("stiffer for its weight than any solid")
    expect(e.message).toContain("7.85 kg/m³ looks like 7.85 g/cm³")
    expect(e.details).toMatchObject({ path: ["custom", "density"] })
  })

  it("names lb/in³ for 0.284 g/cm³: of the density slips only 27.68 fits (M3)", () => {
    const e = refusal({ density: "0.284 g/cm^3" })
    expect(e.message).toContain("0.284 lb/in³ (7.861 g/cm³)")
    expect(e.fix).toContain('"0.284 lb/in^3"')
  })

  it("refuses a modulus over 1200 GPa and names Pa typed as MPa (M2)", () => {
    const e = refusal({ E: "200e9 MPa" })
    expect(e.message).toContain("No solid is stiffer than diamond")
    expect(e.message).toContain("Pa (200 GPa)")
    expect(e.fix).toContain('"200e9 Pa"')
    expect(e.details).toMatchObject({ path: ["custom", "E"] })
  })

  it("puts the corrected material in the fix, and it decodes", () => {
    const corrected = {
      cmd: "material.assign",
      custom: { name: "Steel", E: "200 GPa", nu: 0.3, density: "7850 kg/m^3" },
    } as const
    expect(refusal({ density: "7850 g/cm^3" }).fix).toContain(commandText(corrected))
    expect(Result.isSuccess(decodeCommand(corrected))).toBe(true)
  })

  it("refuses inside study.apply, naming the step's field", () => {
    const r = decodeCommand({
      cmd: "study.apply",
      commands: [
        {
          cmd: "material.assign",
          custom: { name: "Steel", E: "200 GPa", nu: 0.3, density: "7850 g/cm^3" },
        },
      ],
    })
    expect(Result.isFailure(r) ? r.failure.message : "").toMatch(
      /^commands\[0\] \(material\.assign\)/,
    )
  })
})

describe("the library's own rows, typed in as custom materials", () => {
  it("are all accepted (72 rows)", () => {
    expect(MATERIAL_IDS).toHaveLength(72)
    for (const id of MATERIAL_IDS) {
      const r = decodeCommand({ cmd: "material.assign", custom: asCustom(id) })
      expect(Result.isSuccess(r), `${id}: ${Result.isFailure(r) ? r.failure.message : ""}`).toBe(
        true,
      )
    }
  })

  it("raise no plausibility finding", () => {
    for (const id of MATERIAL_IDS) {
      const r = decodeCommand({ cmd: "material.assign", custom: asCustom(id) })
      if (Result.isFailure(r) || r.success.cmd !== "material.assign" || !("custom" in r.success))
        throw new Error(id)
      expect(implausibleMaterial(r.success.custom), id).toEqual([])
    }
  })
})

describe("a custom material's thermal properties (MA-5)", () => {
  it("parses conductivity, expansion, specific heat and their temperature into internal units", () => {
    const r = assign({
      conductivity: "16 W/(m*K)",
      expansion: "17.3e-6 /K",
      specificHeat: "500 J/(kg*K)",
      thermalReference: "68 °F",
    })
    if (Result.isFailure(r)) throw new Error(r.failure.message)
    if (r.success.cmd !== "material.assign" || !("custom" in r.success))
      throw new Error("not custom")
    const c = r.success.custom
    expect(c.conductivity?.value).toBe(16)
    expect(c.expansion?.value).toBeCloseTo(17.3e-6, 12)
    // mJ/(t·K): 1 J/(kg·K) is 1e6.
    expect(c.specificHeat?.value).toBe(5e8)
    expect(c.thermalReference?.value).toBeCloseTo(20, 9)
  })

  it("refuses a bare number for conductivity", () => {
    const e = refusal({ conductivity: "16" })
    expect(e._tag).toBe("InvalidCommand")
    expect(e.message).toContain('"custom.conductivity": "16" has no unit')
  })
})
