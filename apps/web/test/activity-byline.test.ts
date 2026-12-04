import { describe, expect, it } from "vitest"
import { MUTATING_COMMAND_NAMES } from "@loadpath/contracts"
import { bylineOf, shortByline } from "../src/lib/activity"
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

// The live demo's pill read "Claude replaced geometry l-bracket.step with l-…": the full change,
// cut off. The pill says it in a few words from the command catalog; the full line is the feed's.
describe("shortByline", () => {
  const withCmd = (cmd: Record<string, unknown>, name = "Claude") =>
    ({
      ...entry("Replaced geometry examples/l-bracket.step with examples/l-bracket-v2.step", name),
      cmd,
    }) as unknown as HistorySnapshot

  it("says who did what in a short past-tense sentence", () => {
    expect(shortByline(withCmd({ cmd: "geometry.import", path: "examples/l-bracket.step" }))).toBe(
      "Claude opened a part.",
    )
    expect(shortByline(withCmd({ cmd: "support.add", kind: "fixed", target: "hole1" }))).toBe(
      "Claude added a fixture.",
    )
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
