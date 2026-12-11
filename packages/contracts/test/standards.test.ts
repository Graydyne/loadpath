import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type StandardsInForce,
  companyMaterialCommand,
  companyMinimum,
  parseCommand,
  parseStandards,
  standardsChange,
  STANDARDS_FIELD_LABELS,
  standardsFieldWords,
  standardsLine,
} from "../src"

/*
 * The company standards file at its boundary: a valid file decodes into rules, and anything else
 * is one plain error that names the file, the field and the fix.
 */

const FILE = "/work/acme/loadpath.standards.json"
const EXAMPLE = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "examples",
  "standards",
  "loadpath.standards.json",
)

const valid = {
  name: "Acme standards",
  version: "3",
  minimumSafetyFactor: { default: 2, buckling: 3 },
  materials: {
    company: [
      {
        id: "acme-6061-plate",
        name: "6061-T6 plate (ACME-M-12)",
        E: "68.9 GPa",
        nu: 0.33,
        density: "2.70 g/cm^3",
        yield: "240 MPa",
        ultimate: "290 MPa",
        source: "ACME-M-12 rev C, table 2",
      },
    ],
    forbid: ["pla"],
  },
  require: { meshConvergence: true, trust: "trusted with caveats" },
  mesh: { maxElementSize: "4 mm" },
  report: { company: "Acme", documentPrefix: "ACME-FEA-", checkedBy: true, units: ["mm-N-MPa"] },
}

const parsed = (json: unknown) => parseStandards(JSON.stringify(json), FILE)

const refusal = (json: unknown) => {
  const result = parsed(json)
  if (Result.isSuccess(result)) throw new Error("decoded a file that should be refused")
  return result.failure
}

describe("a company standards file", () => {
  it("decodes a valid file into its rules", () => {
    const rules = Result.getOrThrow(parsed(valid))
    expect(rules.name).toBe("Acme standards")
    expect(rules.materials?.company?.[0]?.E.value).toBeCloseTo(68_900)
    expect(rules.mesh?.maxElementSize?.value).toBe(4)
    expect(companyMinimum(rules, "static")).toBe(2)
    expect(companyMinimum(rules, "buckling")).toBe(3)
    expect(companyMinimum(rules, "modal")).toBeNull()
  })

  it("reads comments and trailing commas (JSONC)", () => {
    const text = `{
      // The engineering manual, chapter 4
      "name": "Acme standards", /* revised */
      "version": "3",
    }`
    expect(Result.getOrThrow(parseStandards(text, FILE)).version).toBe("3")
  })

  it("decodes the example file in examples/standards", () => {
    const rules = Result.getOrThrow(parseStandards(readFileSync(EXAMPLE, "utf8"), EXAMPLE))
    expect(rules.materials?.company?.length).toBeGreaterThan(0)
  })

  it("names the file's path and the dotted field for agents, its name and the field in words for the person", () => {
    const { error, field, plain } = refusal({ ...valid, minimumSafetyFactor: { default: "two" } })
    expect(error._tag).toBe("StandardsFileInvalid")
    expect(error.message).toContain(FILE)
    expect(error.message).toContain("minimumSafetyFactor.default")
    expect(field).toBe("minimumSafetyFactor.default")
    expect(plain).toBe(
      'Company standards not applied: the minimum safety factor must be a number (it says "two").',
    )
    expect(error.fix).toBe(
      "Make the minimum safety factor a number in loadpath.standards.json, then save the file.",
    )
  })

  it.each([
    [
      "a number below the least",
      { minimumSafetyFactor: { default: 0.5 } },
      "Company standards not applied: the minimum safety factor must be a number of at least 1, such as 2.",
    ],
    [
      "a field it does not know, so a misspelt rule is never ignored",
      { minimumSafteyFactor: 2 },
      'Company standards not applied: loadpath.standards.json has a field Loadpath does not know, \u201cminimumSafteyFactor\u201d (did you mean "minimumSafetyFactor").',
    ],
    [
      "an entry of a list, by its number",
      { materials: { company: [{ ...companyRow(), E: "seventy" }] } },
      'Company standards not applied: the elastic modulus of company material 1 is wrong ("seventy" is not a quantity; expected a pressure or stress such as "2 MPa").',
    ],
    [
      "a size written as a bare number",
      { mesh: { maxElementSize: 5 } },
      "Company standards not applied: the largest element size must be written in double quotes (it says 5).",
    ],
  ])("says plainly what is wrong with %s", (_what, rules, plain) => {
    const fault = refusal({ ...valid, ...rules })
    expect(fault.plain).toBe(plain)
    expect(fault.plain).not.toContain("/work/")
    expect(fault.error.fix).not.toContain("/work/")
  })

  it("refuses text that is not JSON, naming the file and the place", () => {
    const result = parseStandards('{ "name": "Acme" "version": "3" }', FILE)
    if (Result.isSuccess(result)) throw new Error("decoded broken JSON")
    expect(result.failure.error.message).toContain(FILE)
    expect(result.failure.plain).toBe(
      "Company standards not applied: loadpath.standards.json is not valid JSON (line 1, column 18).",
    )
  })

  it.each([
    [
      "a material with impossible values",
      { company: [{ ...companyRow(), density: "2700 g/cm^3" }] },
    ],
    ["two materials with one id", { company: [companyRow(), { ...companyRow(), name: "Other" }] }],
    ["a company material with a built-in id", { company: [{ ...companyRow(), id: "al-6061-t6" }] }],
    ["forbidding a material that does not exist", { forbid: ["unobtainium"] }],
  ])("refuses %s", (_what, materials) => {
    expect(refusal({ ...valid, materials }).error._tag).toBe("StandardsFileInvalid")
  })

  it("needs a name and a version", () => {
    expect(refusal({ name: "Acme" }).plain).toBe(
      "Company standards not applied: the version is missing.",
    )
  })
})

function companyRow() {
  return { ...valid.materials.company[0] }
}

describe("a standards field in words", () => {
  it("has words for every field of the schema, numbering an entry of a list", () => {
    // The table's type lists every field of the schema: a field without words does not compile.
    expect(Object.keys(STANDARDS_FIELD_LABELS).length).toBeGreaterThan(30)
    expect(standardsFieldWords(["minimumSafetyFactor", "default"])).toBe("minimum safety factor")
    expect(standardsFieldWords(["materials", "company", "2", "yield"])).toBe(
      "yield strength of company material 3",
    )
    expect(standardsFieldWords(["materials", "company"])).toBe("list of company materials")
    expect(standardsFieldWords(["report", "units", "0"])).toBe("report unit system 1")
  })

  it("keeps the dotted name of a field the schema does not have", () => {
    expect(standardsFieldWords(["minimumSafteyFactor"])).toBe("\u201cminimumSafteyFactor\u201d")
  })
})

describe("the standards in words", () => {
  const rules = Result.getOrThrow(parsed(valid))
  const applied = (fingerprint: string): StandardsInForce => ({
    state: "applied",
    path: FILE,
    chosen: false,
    rules,
    stamp: { name: rules.name, version: rules.version, fingerprint },
  })

  it("names the standards in one line, and says when a file has an error", () => {
    expect(standardsLine(applied("a"))).toBe("Acme standards v3 apply.")
    expect(
      standardsLine({
        state: "error",
        path: FILE,
        chosen: false,
        message: "x",
        field: null,
        plain: "p",
        fix: "y",
      }),
    ).toBe("p")
    expect(standardsLine({ state: "none" })).toBeNull()
  })

  it("says the standards changed only when the file's bytes did", () => {
    const stamp = { name: "Acme standards", version: "3", fingerprint: "a" }
    expect(standardsChange(stamp, applied("a"))).toBeNull()
    expect(standardsChange(stamp, applied("b"))).toMatch(/changed since this study was saved/)
    expect(standardsChange(null, applied("b"))).toBeNull()
  })

  it("offers a company material as a material.assign command that decodes", () => {
    const material = rules.materials?.company?.[0]
    if (material === undefined) throw new Error("no company material")
    const command = Result.getOrThrow(parseCommand(companyMaterialCommand(material)))
    expect(command.cmd).toBe("material.assign")
  })

  it("carries a company material's cited stress-strain curve into its command (PRD H10)", () => {
    const [first] = valid.materials.company
    const plastic = {
      points: [
        { stress: "240 MPa", strain: 0 },
        { stress: "290 MPa", strain: 0.08 },
      ],
      source: "Acme spec AM-12 rev C, figure 4 (true stress-strain)",
    }
    const withCurve = Result.getOrThrow(
      parsed({ ...valid, materials: { ...valid.materials, company: [{ ...first, plastic }] } }),
    )
    const material = withCurve.materials?.company?.[0]
    if (material === undefined) throw new Error("no company material")
    const command = Result.getOrThrow(parseCommand(companyMaterialCommand(material)))
    expect("custom" in command && command.custom.plastic?.source).toBe(plastic.source)
    // A curve without its source is refused: the file names the field.
    const { source: _, ...unsourced } = plastic
    const refused = parsed({
      ...valid,
      materials: { ...valid.materials, company: [{ ...first, plastic: unsourced }] },
    })
    expect(Result.isFailure(refused)).toBe(true)
  })
})
