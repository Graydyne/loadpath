import { describe, expect, it } from "vitest"
import { MATERIAL_IDS, MUTATING_COMMAND_NAMES, commandCatalog, materialLibrary } from "../src"

describe("commandCatalog", () => {
  it("covers every command in the contract exactly once", () => {
    expect(commandCatalog.map((c) => c.name).toSorted()).toEqual(
      [
        "agents.pause",
        "study.cancel",
        "geometry.import",
        "selection.name",
        "selection.remove",
        "study.new",
        "material.assign",
        "support.add",
        "load.add",
        "mesh.set",
        "mesh.refine",
        "study.set",
        "item.update",
        "item.remove",
        "item.suppress",
        "geometry.query",
        "study.check",
        "study.run",
        "results.summary",
        "results.probe",
        "results.render",
        "study.sweep",
        "report.export",
        "study.save",
        "study.open",
        "history.undo",
        "history.redo",
      ].toSorted(),
    )
    expect(MUTATING_COMMAND_NAMES).toHaveLength(13)
  })

  it("gives each command a one-line summary and at least one example", () => {
    for (const spec of commandCatalog) {
      expect(spec.summary.length, spec.name).toBeGreaterThan(15)
      expect(spec.summary, spec.name).not.toContain("\n")
      expect(spec.examples.length, spec.name).toBeGreaterThan(0)
    }
  })

  it("emits self-contained JSON Schemas (no $ref) that close objects", () => {
    for (const spec of commandCatalog) {
      const text = JSON.stringify(spec.jsonSchema)
      expect(text, spec.name).not.toContain("$ref")
      expect(text, spec.name).toContain('"additionalProperties":false')
      expect(text, spec.name).toContain(`"enum":["${spec.name}"]`)
    }
  })

  it("describes unit fields as strings with examples", () => {
    const load = JSON.stringify(commandCatalog.find((c) => c.name === "load.add")?.jsonSchema)
    expect(load).toContain("5 kg")
    expect(load).toContain("standard gravity")
  })
})

describe("materialLibrary", () => {
  it("has the required materials in internal units with sources", () => {
    expect(MATERIAL_IDS).toEqual(
      expect.arrayContaining([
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
      ]),
    )
    const al = materialLibrary["al-6061-t6"]
    expect(al.E).toBeCloseTo(68900)
    expect(al.density).toBeCloseTo(2.7e-9, 15)
    expect(al.yield).toBe(276)
    for (const id of MATERIAL_IDS) {
      const m = materialLibrary[id]
      expect(m.nu, id).toBeGreaterThan(0)
      expect(m.nu, id).toBeLessThan(0.5)
      expect(m.source.length, id).toBeGreaterThan(10)
    }
  })

  it("flags printed plastics so verdicts can warn about layer weakness", () => {
    const printed = MATERIAL_IDS.filter((id) => materialLibrary[id].printed)
    expect(printed.toSorted()).toEqual(["abs", "nylon-pa12", "petg", "pla"])
  })
})
