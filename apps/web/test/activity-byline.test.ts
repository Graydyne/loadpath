import { describe, expect, it } from "vitest"
import { MUTATING_COMMAND_NAMES } from "@loadpath/contracts"
import type { HistoryEntry } from "@loadpath/contracts"
import { bylineOf, shortByline } from "../src/lib/activity"
import { itemText } from "../src/components/activity/ActivityDock"
import type { HistorySnapshot } from "../src/protocol/snapshot"

const entry = (change: string, name = "Claude Code") =>
  ({
    id: "h-1",
    at: "2026-12-03T00:00:00Z",
    author: { kind: "agent", name },
    change,
    sentence: `${name} (agent): ${change}`,
  }) as unknown as HistorySnapshot

describe("bylineOf", () => {
  it("names who made the change, in the past tense", () => {
    expect(bylineOf(entry("Set target safety factor 2."))).toBe(
      "Claude Code set target safety factor 2.",
    )
  })
  it("keeps the case of a leading acronym", () => {
    expect(bylineOf(entry("STEP file imported"))).toBe("Claude Code STEP file imported")
  })
  it("keeps the whole change when the author's name looks like an author prefix", () => {
    // The sentence used to be stripped of "Name (kind): ", which ate part of this name.
    expect(bylineOf(entry("Removed load-1", "A (b): c"))).toBe("A (b): c removed load-1")
  })
})

const withCmd = (cmd: Record<string, unknown>, name = "Claude") =>
  ({
    ...entry("Replaced geometry examples/l-bracket.step with examples/l-bracket-v2.step", name),
    cmd,
  }) as unknown as HistorySnapshot

// The live demo's pill read "Claude replaced geometry l-bracket.step with l-…": the full change,
// cut off. The pill says it in a few words from the command catalog; the full line is the feed's.
describe("shortByline", () => {
  it("says who did what in a short past-tense sentence", () => {
    expect(shortByline(withCmd({ cmd: "geometry.import", path: "examples/l-bracket.step" }))).toBe(
      "Claude opened a part.",
    )
    expect(shortByline(withCmd({ cmd: "support.add", kind: "fixed", target: "hole1" }))).toBe(
      "Claude added a fixture.",
    )
  })

  // The pill said "You assigned a material." without naming it; DESIGN.md's pill names the value.
  it("names the value when the change, or its first clause, fits", () => {
    const material = {
      ...entry("Set material Aluminium 6061-T6", "You"),
      author: { kind: "human", name: "You" },
      cmd: { cmd: "material.assign", material: "al-6061-t6" },
    } as unknown as HistorySnapshot
    expect(shortByline(material)).toBe("You set material Aluminium 6061-T6.")
    const load = {
      ...entry("Added force 500 N on the top of the base, −Z", "Claude"),
      cmd: { cmd: "load.add" },
    } as unknown as HistorySnapshot
    expect(shortByline(load)).toBe("Claude added force 500 N.")
  })

  it("fits the pill for every change a person or agent can make", () => {
    for (const name of MUTATING_COMMAND_NAMES) {
      const text = shortByline(withCmd({ cmd: name }))
      expect(text.length, text).toBeLessThanOrEqual(36)
      expect(text, name).toMatch(/^Claude [a-z]+(?: [a-z]+)*\.$/)
      expect(text, name).not.toMatch(/ing\b/)
    }
  })
})

// The feed used to say only "Undid a change": with an agent at work, ⌘Z could take back its step
// and leave no trace of what it was.
describe("an undo or redo row", () => {
  const claude = { kind: "agent", name: "Claude" } as const
  const you = { kind: "human", name: "You" } as const
  const added = {
    id: "h-3",
    cmd: { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    author: claude,
    at: "2026-12-07T00:00:00Z",
    sentence: "Added force 500 N on the top face, −Z",
  } as unknown as HistoryEntry
  const moved = (direction: "undo" | "redo", by: typeof you | typeof claude) =>
    ({ kind: "moved", id: "m1", at: added.at, direction, by, entries: [added] }) as const

  it("names the change, whose it was, and who undid it", () => {
    expect(itemText(moved("undo", you))).toBe(
      "You undid Claude's change: added force 500 N on the top face, −Z",
    )
    expect(itemText(moved("redo", claude))).toBe(
      "Claude redid a change: added force 500 N on the top face, −Z",
    )
  })
})
