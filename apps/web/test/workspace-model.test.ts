import { describe, expect, it } from "vitest"
import type { Author, CommandJson } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { activityItems, groupActivity } from "../src/lib/activity"
import { rightPanel } from "../src/lib/panels"
import type { StudySnapshot } from "../src/protocol"

// The workspace shows the right dock only when it has something to say, and an agent's burst of
// changes undoes as one set. Both are decided in src/lib, tested here against the mock session.

const you: Author = { kind: "human", name: "You" }
const claude: Author = { kind: "agent", name: "Claude" }

/** A value as every client reads it, over JSON (where -0 is 0). */
const overJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v))

async function snap(c: MockSessionClient): Promise<StudySnapshot> {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}
async function send(c: MockSessionClient, cmd: CommandJson, by: Author) {
  const r = await c.execute(cmd, by)
  expect(r.ok, JSON.stringify(r)).toBe(true)
}

describe("rightPanel", () => {
  it("shows nothing before a part, the guide while blocked, nothing once ready", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    expect(rightPanel(await snap(c), false)).toBeNull()
    await send(c, { cmd: "geometry.import", path: "l-bracket.step" }, you)
    expect(rightPanel(await snap(c), false)).toBe("guide")
    expect(rightPanel(await snap(c), true)).toBe("editor")
    await send(c, { cmd: "material.assign", material: "al-6061-t6" }, you)
    await send(c, { cmd: "support.add", kind: "fixed", target: "hole1" }, you)
    await send(
      c,
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      you,
    )
    expect(rightPanel(await snap(c), false)).toBeNull()
    // Saved results that could not be opened: the dock says why instead of showing nothing.
    const note = "The saved results of this study could not be read, so they were not used."
    expect(rightPanel({ ...(await snap(c)), resultsNote: note }, false)).toBe("resultsNote")
  })

  it("opens a saved demo study with its results, as the server does", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    await send(c, { cmd: "geometry.import", path: "l-bracket.step" }, you)
    await send(c, { cmd: "material.assign", material: "al-6061-t6" }, you)
    await send(c, { cmd: "support.add", kind: "fixed", target: "hole1" }, you)
    await send(
      c,
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      you,
    )
    await send(c, { cmd: "study.save", path: "bracket.loadpath.json" }, you)
    await send(c, { cmd: "study.run" }, you)
    const before = (await snap(c)).results
    await send(c, { cmd: "study.open", path: "bracket.loadpath.json" }, you)
    const after = (await snap(c)).results
    expect(after?.stale).toBe(false)
    expect(overJson(after?.summary)).toEqual(overJson(before?.summary))
    expect(rightPanel(await snap(c), false)).toBe("verdict")
  })
})

describe("groupActivity", () => {
  it("groups an agent's consecutive changes and knows they can undo as one", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    await send(c, { cmd: "geometry.import", path: "l-bracket.step" }, you)
    await send(c, { cmd: "material.assign", material: "al-6061-t6" }, claude)
    await send(c, { cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
    const s = await snap(c)
    const groups = groupActivity(activityItems(s.history, []), s.history)
    expect(groups.map((g) => [g.author?.name, g.changes.length, g.atTail])).toEqual([
      ["You", 1, false],
      ["Claude", 2, true],
    ])
    // One undo call removes the whole set.
    const first = groups[1]?.changes[0]
    expect(first).toBeDefined()
    await send(c, { cmd: "history.undo", to: first ?? "" }, you)
    expect((await snap(c)).history.map((h) => h.author.name)).toEqual(["You"])
  })
})
