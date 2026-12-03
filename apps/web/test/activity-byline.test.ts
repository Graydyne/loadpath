import { describe, expect, it } from "vitest"
import { bylineOf } from "../src/lib/activity"
import type { HistorySnapshot } from "../src/protocol/snapshot"

const entry = (sentence: string, name = "Claude Code") =>
  ({
    id: "h-1",
    at: "2026-12-03T00:00:00Z",
    author: { kind: "agent", name },
    sentence,
  }) as unknown as HistorySnapshot

describe("bylineOf", () => {
  it("names who made the change, in the past tense", () => {
    expect(bylineOf(entry("Claude Code (agent): Set target safety factor 2."))).toBe(
      "Claude Code set target safety factor 2.",
    )
  })
  it("keeps the case of a leading acronym", () => {
    expect(bylineOf(entry("Claude Code (agent): STEP file imported"))).toBe(
      "Claude Code STEP file imported",
    )
  })
})
