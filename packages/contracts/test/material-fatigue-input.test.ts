import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  FatigueInputSchema,
  StoredCustomMaterialSchema,
  companyMinimum,
  companyMaterialCommand,
  fatigueDataOf,
  parseStandards,
} from "../src/index"

/*
 * Fatigue data as a custom or company material gives it: decoded once with its source, refused
 * when the points cannot be an S-N curve, and carried through a company material into the
 * material.assign command; a company's fatigue minimum is its own, never the default's.
 */

const decode = Schema.decodeUnknownResult(FatigueInputSchema)

describe("fatigue data on a material", () => {
  it("decodes each kind with its source and describes the test in words", () => {
    const points = decode({
      kind: "points",
      points: [
        ["1e3", "560 MPa"],
        ["1e6", "310 MPa"],
      ],
      source: "own test data",
    })
    expect(Result.isSuccess(points)).toBe(true)
    if (Result.isSuccess(points)) {
      const data = fatigueDataOf(points.success)
      expect(data.source).toBe("own test data")
      expect(data.curve).toMatchObject({ kind: "points", test: "axial" })
      expect(data.conditions).toContain("2 measured points")
    }
  })

  it("refuses points whose amplitude rises with cycles, and a source left out", () => {
    const rising = decode({
      kind: "points",
      points: [
        ["1e3", "300 MPa"],
        ["1e6", "310 MPa"],
      ],
      source: "own test data",
    })
    expect(Result.isFailure(rising)).toBe(true)
    expect(String(Result.isFailure(rising) ? rising.failure : "")).toContain("amplitude falls")
    expect(Result.isFailure(decode({ kind: "endurance", limit: "310 MPa", f: 0.9 }))).toBe(true)
  })

  it("is optional on a custom material, so older study files read as they did", () => {
    const old = { name: "Steel", E: "200 GPa", nu: 0.3, density: "7.85 g/cm^3" }
    expect(Result.isSuccess(Schema.decodeUnknownResult(StoredCustomMaterialSchema)(old))).toBe(true)
  })
})

const STANDARDS = (extra: string) => `{
  "name": "Test standards",
  "version": "1",
  "minimumSafetyFactor": { "default": 2.0 ${extra} },
  "materials": { "company": [{
    "id": "acme-1050",
    "name": "1050 steel (ACME-7)",
    "E": "207 GPa",
    "nu": 0.29,
    "density": "7.85 g/cm^3",
    "yield": "345 MPa",
    "ultimate": "620 MPa",
    "fatigue": { "kind": "endurance", "limit": "310 MPa", "f": 0.86, "source": "ACME-7 table 4" },
    "source": "ACME-7 rev B"
  }] }
}`

describe("company standards and fatigue", () => {
  it("sets a fatigue minimum only where the file names one: the default does not cover it", () => {
    const plain = Result.getOrThrow(parseStandards(STANDARDS(""), "loadpath.standards.json"))
    expect(companyMinimum(plain, "static")).toBe(2)
    expect(companyMinimum(plain, "fatigue")).toBeNull()
    const own = Result.getOrThrow(
      parseStandards(STANDARDS(', "fatigue": 1.5'), "loadpath.standards.json"),
    )
    expect(companyMinimum(own, "fatigue")).toBe(1.5)
  })

  it("carries a company material's fatigue data into the command that assigns it", () => {
    const rules = Result.getOrThrow(parseStandards(STANDARDS(""), "loadpath.standards.json"))
    const [material] = rules.materials?.company ?? []
    if (material === undefined) throw new Error("the file has a company material")
    expect(companyMaterialCommand(material).custom).toMatchObject({
      ultimate: "620 MPa",
      fatigue: { kind: "endurance", limit: "310 MPa", f: 0.86, source: "ACME-7 table 4" },
    })
  })
})
