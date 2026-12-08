import { describe, expect, it } from "vitest"
import { changedWords, projectNameOf, projectVerdictText } from "../src"

/* The words the lobby and an agent read for a project: one wording everywhere. */

const iso = (t: number) => new Date(t).toISOString()

const at = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime()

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
      projectVerdictText({ state: "current", outcome: "fails", safetyFactor: 0.8, ...run }),
    ).toBe("Fails, safety factor 0.80")
    expect(
      projectVerdictText({ state: "current", outcome: "refused", safetyFactor: null, ...run }),
    ).toBe("No trusted result")
    expect(
      projectVerdictText({ state: "current", outcome: "unchecked", safetyFactor: null, ...run }),
    ).toBe("Solved, no target")
  })

  it("say when a project changed in plain words, by local calendar day", () => {
    const now = at(2026, 12, 7, 15)
    expect(changedWords(iso(now - 20_000), now)).toBe("just now")
    expect(changedWords(iso(now - 60_000), now)).toBe("a minute ago")
    expect(changedWords(iso(now - 5 * 60_000), now)).toBe("5 minutes ago")
    expect(changedWords(iso(at(2026, 12, 7, 9)), now)).toBe("6 hours ago")
    expect(changedWords(iso(at(2026, 12, 6, 23, 30)), now)).toBe("yesterday")
    expect(changedWords(iso(at(2026, 12, 3)), now)).toBe("4 days ago")
    expect(changedWords(iso(at(2026, 11, 3)), now)).toBe("on 3 Nov")
    expect(changedWords(iso(at(2025, 12, 3)), now)).toBe("on 3 Dec 2025")
    expect(changedWords("not a date", now)).toBe("at an unknown time")
    // A clock a little behind the file's is not "in the future".
    expect(changedWords(iso(now + 5_000), now)).toBe("just now")
  })

  it("name a project by its file, in any script", () => {
    expect(projectNameOf("/Users/maya/Documents/Loadpath/Bracket v2.loadpath.json")).toBe(
      "Bracket v2",
    )
    expect(projectNameOf("C:\\Users\\maya\\支架 試作.loadpath.json")).toBe("支架 試作")
  })
})
