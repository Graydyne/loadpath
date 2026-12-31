import { describe, expect, it } from "vitest"
import {
  type Author,
  COMMAND_LINE,
  type StepChange,
  historyLabel,
  historyMoveSentence,
} from "../src"

const you: Author = { kind: "human", name: "You" }
const maya: Author = { kind: "human", name: "Maya" }
const script: Author = { kind: "script", name: "Maya" }
const claude: Author = { kind: "agent", name: "Claude" }
const added = (author: Author): StepChange => ({
  author,
  change: "Added force 500 N on the top face, −Z",
})

describe("historyLabel says what undo and redo will move, and whose it was", () => {
  it("names your own change without an author", () => {
    expect(historyLabel("undo", [added(you)], you)).toBe(
      "Undo added force 500 N on the top face, −Z",
    )
  })

  it("names an agent's change and the agent", () => {
    expect(historyLabel("undo", [added(claude)], you)).toBe(
      "Undo added force 500 N on the top face, −Z (Claude)",
    )
  })

  it("names another person's change and the person", () => {
    expect(historyLabel("redo", [added(maya)], you)).toBe(
      "Redo added force 500 N on the top face, −Z (Maya)",
    )
  })

  it("says a script's change is a script's, though someone gave it their name", () => {
    expect(historyLabel("undo", [added(script)], you)).toMatch(/ \(Maya \(script\)\)$/)
    expect(historyMoveSentence("undo", [added(script)], you)).toMatch(
      /^You undid Maya \(script\)'s change: /,
    )
    const unnamed: Author = { kind: "script", name: COMMAND_LINE }
    expect(historyLabel("undo", [added(unnamed)], you)).toMatch(/ \(command line\)$/)
  })

  it("names the user's change to the agent that would undo it", () => {
    expect(historyLabel("undo", [added(you)], claude)).toMatch(/\(You\)$/)
  })

  it("counts the changes one step moves (a study.apply)", () => {
    const removed = (n: number): StepChange => ({ author: you, change: `Removed Bolt ${n}` })
    expect(historyLabel("undo", [removed(1), removed(2), removed(3)], you)).toBe(
      "Undo removed Bolt 3 and 2 more changes",
    )
  })

  it("is plain Undo or Redo when nothing can move", () => {
    expect(historyLabel("undo", null, you)).toBe("Undo")
    expect(historyLabel("redo", [], you)).toBe("Redo")
  })

  it("keeps the case of an acronym", () => {
    expect(historyLabel("undo", [{ author: you, change: "STEP file imported" }], you)).toBe(
      "Undo STEP file imported",
    )
  })
})

describe("historyMoveSentence says it again in the activity feed", () => {
  it("names who moved it, the change, and whose change it was", () => {
    expect(historyMoveSentence("undo", [added(claude)], you)).toBe(
      "You undid Claude's change: added force 500 N on the top face, −Z",
    )
    expect(historyMoveSentence("redo", [added(claude)], claude)).toBe(
      "Claude redid a change: added force 500 N on the top face, −Z",
    )
  })

  // "You undid added fixed support …" read as broken English: the change now follows a colon.
  it("reads as a sentence for several changes and several authors", () => {
    expect(historyMoveSentence("undo", [added(you), added(claude)], you)).toBe(
      "You undid Claude's 2 changes: added force 500 N on the top face, −Z and 1 more",
    )
    expect(historyMoveSentence("undo", [added(maya), added(claude)], you)).toBe(
      "You undid 2 changes: added force 500 N on the top face, −Z and 1 more (Maya, Claude)",
    )
  })
})
