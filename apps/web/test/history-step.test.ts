import { describe, expect, it } from "vitest"
import type { Author, CommandJson, HistoryEntry, SessionEvent } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { StudySnapshot } from "../src/protocol"
import { affectedRow, historyLabelOf, movedSentence } from "../src/lib/history-step"
import { COMMAND_SPECS, labelOf } from "../src/lib/commands"

/*
 * Undo names its change and whose it was, before and after: the menu says "Undo added force …
 * (Claude)", the activity feed "You undid Claude's change: added force …", and the changed row is
 * selected afterwards. The words come from the snapshot, so an agent's reply says the same.
 */

const you: Author = { kind: "human", name: "You" }
const claude: Author = { kind: "agent", name: "Claude" }

async function session(setup: readonly [CommandJson, Author][]) {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  const events: SessionEvent[] = []
  c.subscribe((e) => events.push(e))
  for (const [command, author] of [
    [{ cmd: "geometry.import", path: "l-bracket.step" }, you] as const,
    ...setup,
  ]) {
    const r = await c.execute(command, author)
    if (!r.ok) throw new Error(r.error.message)
  }
  const snap = async (): Promise<StudySnapshot> => {
    const r = await c.snapshot()
    if (!r.ok) throw new Error(r.error.message)
    return r.snapshot
  }
  /** The undo or redo event's changes, as the activity feed gets them. */
  const moved = () => {
    const e = events.findLast((x) => x.type === "study.changed")
    if (e === undefined || e.reason === "open") throw new Error("no undo or redo event")
    return e
  }
  return { c, snap, moved }
}

const force = {
  cmd: "load.add",
  kind: "force",
  target: "hole3",
  value: "500 N",
  direction: "-Z",
} as const

describe("Undo and Redo say what they will move", () => {
  it("names an agent's change and the agent; your own without a name", async () => {
    const s = await session([[force, claude]])
    const label = historyLabelOf("undo", await s.snap())
    expect(label).toMatch(/^Undo added .*500 N.* \(Claude\)$/)
    const mine = await session([[force, you]])
    expect(historyLabelOf("undo", await mine.snap())).not.toMatch(/\(/)
  })

  it("is the label the command registry shows", async () => {
    const s = await session([[force, claude]])
    const snap = await s.snap()
    const undo = COMMAND_SPECS.find((c) => c.id === "edit.undo")
    if (undo === undefined) throw new Error("no undo command")
    expect(labelOf(undo, { snap } as never)).toBe(historyLabelOf("undo", snap))
  })

  it("names what redo will replay after an undo", async () => {
    const s = await session([[force, claude]])
    await s.c.execute({ cmd: "history.undo" }, you)
    expect(historyLabelOf("redo", await s.snap())).toMatch(/^Redo added .* \(Claude\)$/)
    expect(historyLabelOf("redo", null)).toBe("Redo")
  })
})

describe("the activity feed says it again, and the changed row is selected", () => {
  it("undoing an agent's add names it, and selects the folder it left", async () => {
    const s = await session([[force, claude]])
    await s.c.execute({ cmd: "history.undo" }, you)
    const e = s.moved()
    expect(movedSentence("undo", e.entries, e.by)).toMatch(
      /^You undid Claude's change: added .*500 N/,
    )
    expect(affectedRow("undo", e.entries, await s.snap())).toBe("loads")
  })

  it("redoing the add selects the item it brought back", async () => {
    const s = await session([[force, claude]])
    await s.c.execute({ cmd: "history.undo" }, you)
    await s.c.execute({ cmd: "history.redo" }, you)
    const e = s.moved()
    expect(movedSentence("redo", e.entries, e.by)).toMatch(/^You redid Claude's change: added /)
    const after = await s.snap()
    expect(affectedRow("redo", e.entries, after)).toBe(after.items.at(-1)?.id)
  })

  it("undoing an edit selects the item it edited", async () => {
    const s = await session([[force, you]])
    const id = (await s.snap()).items[0]?.id ?? ""
    await s.c.execute({ cmd: "item.update", id, patch: { value: "750 N" } }, claude)
    await s.c.execute({ cmd: "history.undo" }, you)
    expect(affectedRow("undo", s.moved().entries, await s.snap())).toBe(id)
  })

  it("names your own undo of your own change without brackets", () => {
    const entry = {
      id: "h-2",
      cmd: { cmd: "study.set", targetSafetyFactor: 2 },
      author: you,
      at: "2026-12-07T00:00:00Z",
      sentence: "Set target safety factor 2",
    } as unknown as HistoryEntry
    expect(movedSentence("undo", [entry], you)).toBe(
      "You undid a change: set target safety factor 2",
    )
    expect(affectedRow("undo", [entry], {} as StudySnapshot)).toBeNull()
  })
})
