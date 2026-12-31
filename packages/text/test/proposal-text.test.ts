import { type Author, makeProposalId, type ProposalSnapshot } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { formatProposal } from "../src"

const by = (author: Author, changes: number): ProposalSnapshot => ({
  id: makeProposalId(1),
  by: author,
  at: "2026-12-30T10:00:00.000Z",
  version: 3,
  revision: 2,
  commands: Array.from({ length: changes }, () => ({ cmd: "mesh.set", size: "2 mm" }) as const),
  changes: Array.from({ length: changes }, () => "Set mesh size 2 mm"),
  items: [],
  intent: [],
  problems: [],
  status: { state: "pending" },
})

describe("a waiting proposal in words", () => {
  it.each<[string, Author, string]>([
    ["an agent", { kind: "agent", name: "Claude" }, "by Claude is waiting"],
    ["a named script", { kind: "script", name: "nightly" }, "by nightly (script) is waiting"],
    ["a command", { kind: "script", name: "command line" }, "by command line is waiting"],
  ])("from %s names it and says what to tell the person", (_who, author, named) => {
    const said = formatProposal(by(author, 3))
    expect(said).toContain(named)
    // No words assume a chat: a script prints the sentence.
    expect(said).not.toMatch(/chat/)
    expect(said).toContain('"Waiting in Loadpath: accept or reject 3 changes."')
  })

  it("counts one change as one", () => {
    expect(formatProposal(by({ kind: "agent", name: "Claude" }, 1))).toContain(
      "accept or reject 1 change.",
    )
  })

  it("counts the changes the person sees, not the commands behind them, everywhere it counts", () => {
    const two = {
      ...by({ kind: "agent", name: "Claude" }, 1),
      changes: ["Held fixed at the left hole.", "Loaded by a 500 N force on the right hole."],
    }
    const maya = { kind: "human", name: "Maya" } as const
    for (const said of [
      formatProposal(two),
      formatProposal({ ...two, status: { state: "accepted", by: maya } }),
    ]) {
      expect(said).toContain("2 changes")
      expect(said).not.toMatch(/\b1 change\b/)
    }
  })
})
