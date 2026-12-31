import { describe, expect, it } from "vitest"
import { formatAgo, projectNameOf, projectVerdictText } from "../src"

/* The words the lobby and an agent read for a project: one wording everywhere. */

const iso = (t: number) => new Date(t).toISOString()

const at = (y: number, m: number, d: number, h = 12, min = 0) => Date.UTC(y, m - 1, d, h, min)

describe("project words", () => {
  it("say a verdict as the person reads it", () => {
    const run = { finishedAt: "2026-12-01T10:00:00Z" } as const
    expect(projectVerdictText({ state: "unsolved" })).toBe("Not solved yet")
    expect(
      projectVerdictText({ state: "stale", outcome: "holds", safetyFactor: 3.7, ...run }),
    ).toBe("Needs a re-run")
    expect(
      projectVerdictText({ state: "current", outcome: "holds", safetyFactor: 3.7172, ...run }),
    ).toBe("Holds, safety factor 3.72")
    expect(
      projectVerdictText({ state: "current", outcome: "fails", safetyFactor: 0.81, ...run }),
    ).toBe("Fails, safety factor 0.81")
    expect(
      projectVerdictText({ state: "current", outcome: "refused", safetyFactor: null, ...run }),
    ).toBe("No trusted result")
    expect(
      projectVerdictText({ state: "current", outcome: "unchecked", safetyFactor: null, ...run }),
    ).toBe("Solved, no verdict")
    expect(projectVerdictText({ state: "unopened", ...run })).toBe("Open to see the verdict")
  })

  it("say when a project changed in plain words, by calendar day", () => {
    const zone = { locale: "en-GB", timeZone: "Europe/London" }
    const nowMs = Date.UTC(2026, 11, 7, 15)
    const now = new Date(nowMs)
    const words = (t: number | string) => formatAgo(typeof t === "string" ? t : iso(t), now, zone)
    expect(words(nowMs - 20_000)).toBe("just now")
    expect(words(nowMs - 60_000)).toBe("a minute ago")
    expect(words(nowMs - 5 * 60_000)).toBe("5 minutes ago")
    expect(words(at(2026, 12, 7, 9))).toBe("6 hours ago")
    expect(words(at(2026, 12, 6, 23, 30))).toBe("yesterday")
    expect(words(at(2026, 12, 3))).toBe("4 days ago")
    expect(words(at(2026, 11, 3))).toBe("on 3 Nov")
    expect(words(at(2025, 12, 3))).toBe("on 3 Dec 2025")
    expect(words("not a date")).toBe("at an unknown time")
    // A clock a little behind the file's is not "in the future".
    expect(words(nowMs + 5_000)).toBe("just now")
  })

  it("name a project by its file, in any script", () => {
    expect(projectNameOf("/Users/maya/Documents/Loadpath/Bracket v2.loadpath.json")).toBe(
      "Bracket v2",
    )
    expect(projectNameOf("C:\\Users\\maya\\支架 試作.loadpath.json")).toBe("支架 試作")
  })
})
