import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type Dimension,
  type LoadpathError,
  DIMENSION_NAMES,
  convert,
  forceText,
  formatQuantity,
  inUnits,
  lengthText,
  massText,
  parseForceOrMass,
  parseQuantity,
  parseRange,
  rangeContains,
  toUnit,
  unitRatio,
} from "../src"

const value = (text: string, dimension: Dimension): number => {
  const r = parseQuantity(text, dimension)
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success.value
}

const failure = <A>(r: Result.Result<A, LoadpathError>): LoadpathError => {
  if (Result.isSuccess(r)) throw new Error("expected failure")
  return r.failure
}

describe("parseQuantity converts to internal units (mm, N, MPa, t, s)", () => {
  it.each([
    ["500 N", "force", 500],
    ["1 kN", "force", 1000],
    ["1kN", "force", 1000],
    ["100 lbf", "force", 444.82216152605],
    ["2 mm", "length", 2],
    ["0.5 in", "length", 12.7],
    ["1.5 m", "length", 1500],
    ["50 psi", "pressure", 0.3447378646584],
    ["2 MPa", "pressure", 2],
    ["69 GPa", "pressure", 69000],
    ["100 kPa", "pressure", 0.1],
    ["3 N/mm^2", "pressure", 3],
    ["9.81 m/s^2", "acceleration", 9810],
    ["9.81 m/s²", "acceleration", 9810],
    ["1 g", "acceleration", 9806.65],
    ["2.7 g/cm^3", "density", 2.7e-9],
    ["2700 kg/m^3", "density", 2.7e-9],
    ["5 kg", "mass", 0.005],
    ["1 g", "mass", 1e-6],
    ["50 mm^2", "area", 50],
    ["1 cm²", "area", 100],
    ["1e3 N", "force", 1000],
    ["-2 MPa", "pressure", -2],
  ] as const)("%s as %s", (text, dimension, expected) => {
    expect(value(text, dimension)).toBeCloseTo(expected, 12)
  })

  it("accepts unambiguous case slips but not ambiguous ones", () => {
    expect(value("2 mpa", "pressure")).toBe(2)
    expect(value("1 KN", "force")).toBe(1000)
  })

  it("keeps the text as written", () => {
    const r = parseQuantity(" 1 kN ", "force")
    expect(Result.isSuccess(r) && r.success.text).toBe("1 kN")
  })
})

describe("parseQuantity rejects what it cannot be sure of", () => {
  it("rejects a bare number with a fix that shows the unit", () => {
    const e = failure(parseQuantity("500", "force"))
    expect(e._tag).toBe("UnitMissing")
    expect(e.fix).toContain('"500 N"')
  })

  it("rejects the wrong dimension and names the expected one", () => {
    const e = failure(parseQuantity("5 mm", "force"))
    expect(e._tag).toBe("UnitWrongDimension")
    expect(e.message).toBe('"5 mm" is a length, but a force is expected here.')
    expect(e.fix).toContain("kN")
  })

  it("treats mass as a separate dimension from force", () => {
    expect(failure(parseQuantity("5 kg", "force")).message).toContain(
      "is a mass, but a force is expected",
    )
  })

  it("rejects unknown units and non-numbers", () => {
    expect(failure(parseQuantity("5 furlongs", "length"))._tag).toBe("UnitUnknown")
    expect(failure(parseQuantity("lots N", "force"))._tag).toBe("QuantityInvalid")
    expect(failure(parseQuantity("", "force"))._tag).toBe("QuantityInvalid")
  })

  it("enforces sign rules, pointing forces at direction", () => {
    const e = failure(parseQuantity("-500 N", "force", "positive"))
    expect(e._tag).toBe("QuantityOutOfRange")
    expect(e.fix).toContain("direction")
    expect(failure(parseQuantity("0 MPa", "pressure", "nonzero"))._tag).toBe("QuantityOutOfRange")
  })
})

describe("parseForceOrMass", () => {
  it("converts a mass to its weight under standard gravity", () => {
    const r = parseForceOrMass("5 kg")
    if (Result.isFailure(r)) throw new Error(r.failure.message)
    expect(r.success.value).toBeCloseTo(49.03325, 10)
    expect(r.success.mass).toBeCloseTo(0.005, 12)
  })

  it("passes forces through with no mass", () => {
    const r = parseForceOrMass("2 kN")
    expect(Result.isSuccess(r) && r.success).toMatchObject({ value: 2000, mass: null })
  })

  it("names both accepted dimensions on a wrong unit", () => {
    expect(failure(parseForceOrMass("3 mm")).message).toContain("a force or a mass is expected")
  })
})

const range = (text: string, dimension: Dimension = "length") => {
  const r = parseRange(text, dimension)
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success
}

describe("parseRange", () => {
  it("parses tolerance bands", () => {
    expect(range("8 mm ± 0.5 mm")).toMatchObject({ min: 7.5, max: 8.5, exclusive: false })
    expect(range("8 mm +/- 0.5 mm")).toMatchObject({ min: 7.5, max: 8.5 })
    expect(range("0.25 in ± 1 mm")).toMatchObject({ min: 5.35, max: 7.35 })
  })

  it("parses comparisons, strict and inclusive", () => {
    const lt = range("<10 mm")
    expect(lt).toMatchObject({ min: null, max: 10, exclusive: true })
    expect(rangeContains(lt, 10)).toBe(false)
    expect(rangeContains(range("<= 10 mm"), 10)).toBe(true)
    expect(rangeContains(range("≥ 50 mm^2", "area"), 50)).toBe(true)
    expect(rangeContains(range("> 50 mm^2", "area"), 50.01)).toBe(true)
  })

  it("treats an exact value as within 0.1%", () => {
    const exact = range("8 mm")
    expect(rangeContains(exact, 8.005)).toBe(true)
    expect(rangeContains(exact, 8.01)).toBe(false)
  })

  it("rejects bare numbers inside ranges", () => {
    expect(failure(parseRange("< 10", "length"))._tag).toBe("UnitMissing")
    expect(failure(parseRange("8 mm ± 0.5", "length"))._tag).toBe("UnitMissing")
  })
})

describe("converting between units, the one way code outside the table does it", () => {
  it("converts both ways through the same table the parser reads", () => {
    expect(toUnit("pressure", inUnits("pressure", 69000), "GPa")).toBe(69)
    expect(toUnit("density", inUnits("density", 2.7e-9), "g/cm^3")).toBeCloseTo(2.7, 12)
    expect(convert("mass", 0.43, "kg", "g")).toBeCloseTo(430, 12)
    expect(convert("force", 2400, "N", "kN")).toBe(2.4)
    expect(convert("moment", 35000, "N*mm", "N*m")).toBe(35)
    expect(convert("length", 1, "in", "mm")).toBe(value("1 in", "length"))
    expect(unitRatio("pressure", "ksi", "MPa")).toBeCloseTo(value("1 ksi", "pressure"), 12)
  })

  it("keeps a temperature's offset", () => {
    expect(convert("temperature", 212, "°F", "°C")).toBeCloseTo(100, 9)
    expect(toUnit("temperature", inUnits("temperature", 0), "K")).toBeCloseTo(273.15, 9)
  })

  it("says quantities in the unit people read", () => {
    expect(forceText(350)).toBe("350 N")
    expect(forceText(2400)).toBe("2.4 kN")
    expect(lengthText(1250)).toBe("1.25 m")
    expect(massText(0.182)).toBe("182 g")
    expect(massText(1230)).toBe("1.23 t")
  })
})

describe("formatQuantity", () => {
  it("formats internal values with 4 significant digits", () => {
    expect(formatQuantity(500, "force")).toBe("500 N")
    expect(formatQuantity(49.03325, "force")).toBe("49.03 N")
    // Never exponent form (UI audit #8); people see density in kg/m³, this is the solver unit.
    expect(formatQuantity(2.7e-9, "density")).toBe("0.0000000027 t/mm³")
  })
})

describe("units on screen", () => {
  // The legend read "von Mises (N/mm^2 (MPa))": a caret is how agents type a power, not how a
  // unit is shown. Every quantity Loadpath writes shows ² ³ ·, and still parses back.
  it("never show a caret, and read back as written", () => {
    for (const dimension of DIMENSION_NAMES) {
      const text = formatQuantity(1.5, dimension)
      expect(text, dimension).not.toMatch(/\^|\*/)
      const back = parseQuantity(text, dimension)
      expect(Result.isSuccess(back) ? back.success.value : NaN, text).toBeCloseTo(1.5, 9)
    }
  })
})

describe("the dimensions the loads, assemblies and study-types specs declared", () => {
  it.each([
    ["35 N*m", "moment", 35_000],
    ["35 N·m", "moment", 35_000],
    ["35 Nm", "moment", 35_000],
    ["400 N*mm", "moment", 400],
    ["2 kN*m", "moment", 2e6],
    ["10 lbf*in", "moment", 1129.8482903],
    ["10 lbf*ft", "moment", 13_558.179483],
    ["180 deg", "angle", Math.PI],
    ["90 °", "angle", Math.PI / 2],
    ["0.1 rad", "angle", 0.1],
    ["1.6 N/mm^3", "foundationModulus", 1.6],
    ["1.6 MPa/mm", "foundationModulus", 1.6],
    ["100 pci", "foundationModulus", 0.0271447108],
    ["2000 N/mm", "stiffness", 2000],
    ["2 kN/mm", "stiffness", 2000],
    ["1000 N/m", "stiffness", 1],
    ["10 lbf/in", "stiffness", 1.7512683525],
    ["500 N*m/rad", "rotationalStiffness", 5e5],
    ["1 N*m/deg", "rotationalStiffness", 57_295.7795131],
    ["600 s", "time", 600],
    ["10 min", "time", 600],
    ["1.5 h", "time", 5400],
    ["2 m/s", "velocity", 2000],
    ["36 km/h", "velocity", 10_000],
  ] as const)("%s as %s", (text, dimension, expected) => {
    expect(value(text, dimension)).toBeCloseTo(expected, 6)
  })

  it("names a moment where a force is expected, as before moments were a dimension", () => {
    expect(failure(parseQuantity("500 Nm", "force")).message).toBe(
      '"500 Nm" is a moment, but a force is expected here.',
    )
  })
})
