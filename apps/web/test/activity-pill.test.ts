import { describe, expect, it } from "vitest"
import type { Author } from "@loadpath/contracts"
import {
  activityPill,
  PILL_QUIET_MS,
  PILL_SETTLE_MS,
  pillFloor,
  type ActivityItem,
} from "../src/lib/activity"
import type { HistorySnapshot } from "../src/protocol/snapshot"

// The pill at the bottom right says who did the latest thing while it is news, then fades out of
// the at-rest budget (DESIGN.md "Information density"). It never reads like a button: it leads
// with the author's glyph, not a bare verb.

const NOW = Date.parse("2026-12-03T12:00:00Z")
const change = (author: Author, msAgo: number): ActivityItem => ({
  kind: "change",
  entry: {
    id: "h-1",
    at: new Date(NOW - msAgo).toISOString(),
    author,
    change: "Set target safety factor 2",
    sentence: `${author.name} (${author.kind}): Set target safety factor 2`,
  } as unknown as HistorySnapshot,
})
const claude: Author = { kind: "agent", name: "Claude Code" }
const you: Author = { kind: "human", name: "You" }
const quiet = { now: NOW, working: false, open: false }

describe("activityPill", () => {
  it("shows a fresh change with its author's glyph", () => {
    expect(activityPill({ ...quiet, latest: change(claude, 1000) })).toMatchObject({
      glyph: "agent",
      shown: true,
    })
    expect(activityPill({ ...quiet, latest: change(you, 1000) })).toMatchObject({
      glyph: "person",
      shown: true,
    })
  })

  it("fades out once the latest change is old news", () => {
    const pill = activityPill({ ...quiet, latest: change(claude, PILL_SETTLE_MS + 1) })
    expect(pill.shown).toBe(false)
    expect(pill.settlesIn).toBeNull()
  })

  it("settles when the news gets old, and says when", () => {
    expect(activityPill({ ...quiet, latest: change(you, 1000) }).settlesIn).toBe(
      PILL_SETTLE_MS - 1000,
    )
  })

  it("treats a change newer than the clock it is given as just made", () => {
    expect(activityPill({ ...quiet, latest: change(you, -60_000) })).toMatchObject({
      shown: true,
      settlesIn: PILL_SETTLE_MS,
    })
  })

  it("stays while an agent works or the feed is open", () => {
    const old = change(claude, 10 * PILL_SETTLE_MS)
    expect(activityPill({ ...quiet, latest: old, working: true }).shown).toBe(true)
    expect(activityPill({ ...quiet, latest: old, open: true }).shown).toBe(true)
  })

  it("is hidden with nothing to say", () => {
    expect(activityPill({ ...quiet, latest: undefined })).toMatchObject({
      shown: false,
      glyph: "history",
    })
  })
})

// The pill's sentence changes with every step an agent takes, so its width jumped in and out under
// the pointer. While the agent is active it only grows; once activity is quiet a moment it settles
// back to its own width.
describe("pillFloor", () => {
  it("only grows while the agent works", () => {
    expect(pillFloor({ floor: 240, natural: 180, working: true, quietFor: 10_000 })).toEqual({
      floor: 240,
      settlesIn: null,
    })
    expect(pillFloor({ floor: 240, natural: 300, working: true, quietFor: 0 }).floor).toBe(300)
  })

  it("holds through a burst of changes, then settles once it is quiet", () => {
    expect(pillFloor({ floor: 240, natural: 180, working: false, quietFor: 200 })).toEqual({
      floor: 240,
      settlesIn: PILL_QUIET_MS - 200,
    })
    expect(
      pillFloor({ floor: 240, natural: 180, working: false, quietFor: PILL_QUIET_MS }),
    ).toEqual({ floor: 180, settlesIn: null })
  })
})
