import { commandCatalog, isMutatingCommandName } from "@loadpath/contracts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { toolsFor } from "../src/index.ts"
import { connect, type Harness } from "./harness.ts"

/*
 * An agent that sent study_apply a command it does not take was told "Use the view_focus tool":
 * a tool name guessed from the command name, for a tool that did not exist. Every tool or command
 * an error's fix names must be a real one.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
})
afterAll(() => h.close())

// The harness is headless: an error may name only the tools it lists.
const TOOL_NAMES = new Set(toolsFor("headless").map((t) => t.name))
const COMMAND_NAMES = new Set<string>(commandCatalog.map((c) => c.name))

/** The names a reply's fix and retry lines point at: tool_names and command.names. */
const namesIn = (text: string) => {
  const advice = text
    .split("\n")
    .filter((l) => /^(Fix|Retry):/.test(l.trim()))
    .join("\n")
  return {
    tools: [...advice.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((m) => m[0]),
    commands: [...advice.matchAll(/\b[a-z]+\.[a-z]+\b/g)].map((m) => m[0]),
  }
}

const expectRealNames = (text: string) => {
  const { tools, commands } = namesIn(text)
  expect(tools.filter((t) => !TOOL_NAMES.has(t))).toEqual([])
  expect(commands.filter((c) => !COMMAND_NAMES.has(c))).toEqual([])
}

describe("error hints name only real tools and commands", () => {
  const notSetup = [...COMMAND_NAMES].filter(
    (c) => !isMutatingCommandName(c) || c === "geometry.import",
  )
  const madeUp = ["view.zoom", "results.sumary", "foo.bar", "camera.move"]

  it.each([...notSetup, ...madeUp])("study_apply given %s", async (cmd) => {
    const reply = await h.call("study_apply", { commands: [{ cmd }] })
    expect(reply.isError).toBe(true)
    expectRealNames(reply.text)
  })

  it("sends a misspelt command's agent to the tool of the command it meant", async () => {
    const reply = await h.call("study_apply", { commands: [{ cmd: "results.sumary" }] })
    expect(reply.text).toContain(
      'Did you mean "results.summary"? The results_summary tool sends it.',
    )
  })

  it("names no tool for a command no tool sends", async () => {
    const reply = await h.call("study_apply", { commands: [{ cmd: "agents.pause" }] })
    expect(reply.text).not.toMatch(/ tool (for it|sends it)/)
  })

  it("an unknown tool's error", async () => {
    const reply = await h.call("view_zoom", {})
    expect(reply.isError).toBe(true)
    expectRealNames(reply.text)
  })
})

/*
 * The session's fixes are commands ({"cmd":"geometry.query"}), which `loadpath run` takes. Over
 * MCP that command is a tool of its own, and an agent that put it in study_apply was refused a
 * second time. A command a tool takes field for field is shown as that tool's call.
 */
describe("fixes are written as the calls this agent makes", () => {
  it("names geometry_query, not a geometry.query command, for an unknown target", async () => {
    await h.call("geometry_import", { sample: "l-bracket" })
    const reply = await h.call("study_apply", {
      commands: [{ cmd: "load.add", kind: "force", target: "top", value: "1 N", direction: "-Z" }],
    })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("geometry_query {}")
    expect(reply.text).not.toContain('{"cmd":"geometry.query"}')
  })

  it("keeps a setup command as a command, since study_apply takes it", async () => {
    const reply = await h.call("study_check", {})
    expect(reply.text).toContain('{"cmd":"material.assign"')
  })
})
