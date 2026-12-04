import { Result, Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  type Access,
  LOOK_COMMANDS,
  type LookCommandName,
  MUTATING_COMMAND_NAMES,
  MutatingCommandSchema,
  type SetupAccess,
  accessOf,
  allowedDuringJob,
  commandCatalog,
  decodeCommand,
  isMutating,
  mcpCategory,
  readsDuringJobText,
  unknownCommandError,
} from "../src"

/*
 * Every fact about a command follows from its one `access` value in the catalog. These tests pin
 * the derived sets, so a change to a command's access is a deliberate, visible change.
 */

describe("command access", () => {
  it("agrees with union membership: a mutating command is setup or replace", () => {
    for (const spec of commandCatalog) {
      for (const example of spec.examples) {
        const command = decodeCommand(example)
        if (Result.isFailure(command)) throw new Error(command.failure.message)
        const inUnion = Schema.is(MutatingCommandSchema)(command.success)
        expect(isMutating(command.success), spec.name).toBe(inUnion)
        if (inUnion) expect(["setup", "replace"], spec.name).toContain(spec.access)
      }
    }
    expect(MUTATING_COMMAND_NAMES).toHaveLength(13)
    // The source table for mutating commands only takes these two; anything else is a type error.
    expectTypeOf<SetupAccess>().toEqualTypeOf<"setup" | "replace">()
  })

  it("derives the look commands", () => {
    const looks = [
      "geometry.query",
      "study.check",
      "results.summary",
      "results.probe",
      "results.render",
      "view.focus",
    ]
    expect([...LOOK_COMMANDS].toSorted()).toEqual(looks.toSorted())
    expectTypeOf<LookCommandName>().toEqualTypeOf<
      | "geometry.query"
      | "study.check"
      | "results.summary"
      | "results.probe"
      | "results.render"
      | "view.focus"
    >()
  })

  it("answers during a job exactly when a command neither changes the study nor starts a job", () => {
    const during = commandCatalog.filter((c) => allowedDuringJob(c.name)).map((c) => c.name)
    expect(during.toSorted()).toEqual(
      [
        ...LOOK_COMMANDS,
        "study.save",
        "report.export",
        "agents.pause",
        "study.cancel",
        "view.set",
        "selection.set",
      ].toSorted(),
    )
    // The Busy fix names exactly that set, so its text cannot disagree with the rule.
    expect(readsDuringJobText().split(", ").toSorted()).toEqual(during.toSorted())
  })

  it("maps access onto the MCP annotation categories", () => {
    expect(mcpCategory("geometry.import")).toBe("replace")
    expect(mcpCategory("study.open")).toBe("replace")
    expect(mcpCategory("history.undo")).toBe("change")
    expect(mcpCategory("load.add")).toBe("change")
    expect(mcpCategory("study.run")).toBe("compute")
    expect(mcpCategory("study.cancel")).toBe("compute")
    expect(mcpCategory("report.export")).toBe("write")
    expect(mcpCategory("results.probe")).toBe("read")
  })

  it("gives every command a doing phrase in plain lower-case words", () => {
    for (const spec of commandCatalog) {
      expect(spec.doing, spec.name).toMatch(/^[a-z][a-z ,'-]+$/)
      expect(spec.doing, spec.name).not.toContain(spec.name)
      const access: Access = accessOf(spec.name)
      expect(access).toBe(spec.access)
    }
  })
})

describe("unknownCommandError", () => {
  it("is the error decodeCommand gives, with the closest names", () => {
    const decoded = decodeCommand({ cmd: "load.ad" })
    expect(Result.isFailure(decoded) && decoded.failure).toEqual(unknownCommandError("load.ad"))
    expect(unknownCommandError("load.ad").message).toBe(
      '"load.ad" is not a Loadpath command; did you mean "load.add"?',
    )
  })
})
