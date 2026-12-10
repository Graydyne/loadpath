import { describe, expect, it } from "vitest"
import { Result } from "effect"
import { MUTATING_COMMAND_NAMES, commandCatalog, decodeCommand } from "../src"

describe("commandCatalog", () => {
  it("covers every command in the contract exactly once", () => {
    expect(commandCatalog.map((c) => c.name).toSorted()).toEqual(
      [
        "agents.pause",
        "standards.use",
        "study.cancel",
        "study.apply",
        "geometry.import",
        "geometry.heal",
        "selection.name",
        "selection.remove",
        "selection.confirm",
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
        "contact.set",
        "connector.add",
        "thermal.add",
        "shell.set",
        "beam.set",
        "body.idealise",
        "geometry.query",
        "material.search",
        "study.check",
        "study.converge",
        "study.run",
        "study.sample",
        "mesh.generate",
        "results.summary",
        "results.probe",
        "results.list",
        "results.render",
        "results.compare",
        "results.export",
        "study.sweep",
        "report.export",
        "study.save",
        "study.open",
        "study.copy",
        "study.follow",
        "study.goal",
        "history.undo",
        "history.redo",
        "view.focus",
        "view.set",
        "selection.set",
        "markup.add",
        "markup.list",
        "markup.reply",
        "markup.resolve",
        "markup.reject",
        "markup.reopen",
        "proposal.accept",
        "proposal.reject",
        "diagnostics.report",
        "tab.list",
        "tab.open",
        "tab.switch",
        "tab.close",
        "tab.reopen",
        "tab.move",
        "app.update",
        "project.list",
        "project.open",
        "project.create",
        "project.rename",
        "project.duplicate",
        "project.delete",
      ].toSorted(),
    )
    expect(MUTATING_COMMAND_NAMES).toHaveLength(21)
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

const failure = (input: unknown) => {
  const r = decodeCommand(input)
  if (Result.isSuccess(r)) throw new Error("expected a failure")
  return r.failure
}

describe("study.apply decoding", () => {
  it("names the step whose command does not decode, with that command's own error", () => {
    const error = failure({
      cmd: "study.apply",
      commands: [
        { cmd: "material.assign", material: "al-6061-t6" },
        { cmd: "load.add", kind: "force", target: "face.top", value: 500, direction: "-Z" },
      ],
    })
    expect(error.message).toMatch(/^commands\[1\] \(load\.add\): /)
    expect(error.details).toMatchObject({ step: 1 })
  })

  it("refuses a command that is not a setup command, naming it", () => {
    const error = failure({
      cmd: "study.apply",
      commands: [{ cmd: "geometry.import", path: "part.step" }],
    })
    expect(error._tag).toBe("InvalidCommand")
    expect(error.message).toMatch(/^commands\[0\] \(geometry\.import\): /)
  })
})
