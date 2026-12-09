import { Result, Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  type Access,
  HUMAN_ONLY_COMMANDS,
  LOOK_COMMANDS,
  type LookCommandName,
  MUTATING_COMMAND_NAMES,
  MutatingCommandSchema,
  type SetupAccess,
  accessOf,
  allowedDuringJob,
  commandCatalog,
  decodeCommand,
  isHumanOnly,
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
    expect(MUTATING_COMMAND_NAMES).toHaveLength(20)
    // The source table for mutating commands only takes these two; anything else is a type error.
    expectTypeOf<SetupAccess>().toEqualTypeOf<"setup" | "replace">()
  })

  it("derives the look commands", () => {
    const looks = [
      "geometry.query",
      "material.search",
      "study.check",
      "results.summary",
      "results.probe",
      "results.render",
      "results.list",
      "results.compare",
      "view.focus",
      "markup.list",
    ]
    expect([...LOOK_COMMANDS].toSorted()).toEqual(looks.toSorted())
    expectTypeOf<LookCommandName>().toEqualTypeOf<
      | "geometry.query"
      | "material.search"
      | "study.check"
      | "results.summary"
      | "results.probe"
      | "results.render"
      | "results.list"
      | "results.compare"
      | "view.focus"
      | "markup.list"
    >()
  })

  it("answers during a job exactly when a command neither changes the study nor starts a job", () => {
    const during = commandCatalog.filter((c) => allowedDuringJob(c.name)).map((c) => c.name)
    expect(during.toSorted()).toEqual(
      [
        ...LOOK_COMMANDS,
        "study.save",
        "report.export",
        // Files of the run's results, written beside the study as a report is.
        "results.export",
        "agents.pause",
        // Choosing the company standards: a run already started is judged by the ones it began with.
        "standards.use",
        "study.cancel",
        // Whether a change to the part's file re-runs on its own: beside the study, not in it.
        "study.follow",
        "view.set",
        "selection.set",
        // Review notes are beside the study, so a run cannot be disturbed by them.
        "markup.add",
        "markup.reply",
        "markup.resolve",
        "markup.reject",
        "markup.reopen",
        // Rejecting a proposal changes nothing, so it can be answered while a run goes on.
        "proposal.reject",
        // Study tabs: a run in one tab never holds up opening, showing or closing another.
        "tab.list",
        "tab.open",
        "tab.switch",
        "tab.close",
        "tab.reopen",
        "tab.move",
        // Projects are files beside the running study: listing, opening or renaming another
        // never waits for a run (an open one's own run holds its autosave, not the command).
        "project.list",
        "project.open",
        "project.create",
        "project.rename",
        "project.duplicate",
        "project.delete",
        // The app's update is beside every study: reading it or asking for a restart never waits.
        "app.update",
        // A draft issue only reads the session and writes beside the study.
        "diagnostics.report",
      ].toSorted(),
    )
    // The Busy fix names exactly that set, so its text cannot disagree with the rule.
    expect(readsDuringJobText().split(", ").toSorted()).toEqual(during.toSorted())
  })

  it("maps access onto the MCP annotation categories", () => {
    expect(mcpCategory("geometry.import")).toBe("replace")
    expect(mcpCategory("study.open")).toBe("replace")
    expect(mcpCategory("study.copy")).toBe("replace")
    expect(mcpCategory("history.undo")).toBe("change")
    expect(mcpCategory("load.add")).toBe("change")
    expect(mcpCategory("study.run")).toBe("compute")
    expect(mcpCategory("study.cancel")).toBe("compute")
    expect(mcpCategory("report.export")).toBe("write")
    expect(mcpCategory("results.probe")).toBe("read")
    expect(mcpCategory("markup.add")).toBe("change")
    expect(mcpCategory("markup.list")).toBe("read")
    expect(mcpCategory("proposal.accept")).toBe("change")
  })

  it("names the commands only a person may send, and each one says so", () => {
    expect([...HUMAN_ONLY_COMMANDS].toSorted()).toEqual(
      [
        "agents.pause",
        "project.delete",
        "proposal.accept",
        "proposal.reject",
        "standards.use",
      ].toSorted(),
    )
    for (const spec of commandCatalog)
      expect(spec.summary.includes("Only a person can send it."), spec.name).toBe(
        isHumanOnly(spec.name),
      )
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
