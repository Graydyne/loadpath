import { describe, expect, it } from "vitest"
import { commandCatalog, type FaceId } from "@loadpath/contracts"
import { agentPhrase, AGENT_PHRASE } from "../src/lib/agent-phrase"

// The agent cursor showed "support.add" under "Claude": a command id in human UI. Every command
// has a present-tense phrase, and the place is said in words.
const f = (s: string) => s as FaceId

describe("agent phrases", () => {
  it("cover every command in the catalog, in words", () => {
    for (const { name } of commandCatalog) {
      expect(AGENT_PHRASE[name], name).toMatch(/^[a-z][a-z ,'-]+$/)
    }
  })
  it("name the faces by the smallest name that covers them", () => {
    const names = [
      { name: "holes.mount", faces: [f("f1"), f("f2")] },
      { name: "hole1", faces: [f("f1")] },
    ]
    expect(agentPhrase("support.add", [f("f1")], names)).toBe("adding a fixture on hole1")
  })
  it("say a named set by the name the user chose", () => {
    const names = [{ name: "base.top", faces: [f("f4"), f("f5")] }]
    expect(agentPhrase("support.add", [f("f4"), f("f5")], names)).toBe(
      "adding a fixture on base.top",
    )
  })
  it("count the faces when no name covers them", () => {
    const names = [{ name: "holes.mount", faces: [f("f1"), f("f2")] }]
    expect(agentPhrase("geometry.query", [f("f1"), f("f3")], names)).toBe("looking at 2 faces")
    expect(agentPhrase("results.probe", [f("f1")], [{ name: "hole1", faces: [f("f1")] }])).toBe(
      "probing hole1",
    )
    expect(agentPhrase("load.add", [f("f9")], names)).toBe("adding a load on a face")
    expect(agentPhrase("results.summary", [], names)).toBe("reading the results")
  })
})
