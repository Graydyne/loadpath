import { commandCatalog } from "@loadpath/contracts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { TOOLS } from "../src/index.ts"
import { type Harness, connect, example } from "./harness.ts"

/*
 * Agent parity for review notes: one tool, markups, sends every markup command, so an agent can
 * do through MCP whatever a person does with notes in the app, and its notes carry its name.
 */

let h: Harness
beforeAll(async () => {
  h = await connect({ agentName: "Claude" })
  await h.call("geometry_import", { path: example("l-bracket") })
})
afterAll(() => h.close())

const FACE_ID = /\b[fe]\d+\b/

describe("the markups tool", () => {
  it("sends every markup command in the catalog, and no other tool does", () => {
    const markupCommands = commandCatalog.map((c) => c.name).filter((n) => n.startsWith("markup."))
    const tool = TOOLS.find((t) => t.name === "markups")
    expect([...(tool?.sends ?? [])].toSorted()).toEqual(markupCommands.toSorted())
    const others = TOOLS.filter((t) => t.name !== "markups").flatMap((t) => t.sends)
    expect(others.filter((c) => c.startsWith("markup."))).toEqual([])
  })

  it("adds a note as the agent, in words, and lists it", async () => {
    const added = await h.call("markups", {
      cmd: "markup.add",
      text: "Edge distance?",
      on: "hole3",
    })
    expect(added.isError).toBe(false)
    expect(added.text).toMatch(/^Added a note on .*hole/)
    // The agent still gets the id to act on, in the note's own line.
    expect(added.text).toContain("note-1 (open)")
    expect(added.text).not.toMatch(FACE_ID)
    const listed = await h.call("markups", { cmd: "markup.list" })
    expect(listed.text).toMatch(/1 review note, 1 open/)
    expect(listed.text).toContain("Claude: Edge distance?")
    expect(h.session.snapshot().markups[0]?.author).toEqual({ kind: "agent", name: "Claude" })
  })

  it("passes on the session's refusal of a reject without a reason", async () => {
    const refused = await h.call("markups", { cmd: "markup.reject", id: "note-1" })
    expect(refused.isError).toBe(true)
    expect(refused.text).toMatch(/reason/)
    const rejected = await h.call("markups", {
      cmd: "markup.reject",
      id: "note-1",
      reason: "Checked by hand: 2.3 diameters.",
    })
    expect(rejected.text).toMatch(/^Rejected the note on .*hole/)
  })

  it("refuses a command that is not a markup command", async () => {
    const reply = await h.call("markups", { cmd: "load.add" })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("markup.list")
  })
})
