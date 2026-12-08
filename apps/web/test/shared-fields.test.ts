import { describe, expect, it } from "vitest"
import type { Author, CommandJson } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { StudySnapshot } from "../src/protocol"
import { type ItemView, itemView } from "../src/lib/study-view"
import {
  bulkDelete,
  bulkEdit,
  bulkSuppress,
  draftOf,
  type Shared,
  sharedFields,
} from "../src/lib/shared-fields"

/*
 * Several items in one Properties panel (Penpot's multiple selection): equal values show, any
 * difference is "Mixed", and only a field the person set is written to every item. A Mixed field
 * has no value in its type, so it cannot be written back by accident.
 */

const you: Author = { kind: "human", name: "You" }
const claude: Author = { kind: "agent", name: "Claude" }

async function study(commands: readonly CommandJson[]) {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  for (const command of [
    { cmd: "geometry.import", path: "l-bracket.step" } as const,
    ...commands,
  ]) {
    const r = await c.execute(command, you)
    if (!r.ok) throw new Error(r.error.message)
  }
  const snap = async (): Promise<StudySnapshot> => {
    const r = await c.snapshot()
    if (!r.ok) throw new Error(r.error.message)
    return r.snapshot
  }
  const items = async (): Promise<ItemView[]> =>
    (await snap()).items.flatMap((i) => itemView(i) ?? [])
  return { c, snap, items }
}

const force = (target: string, value: string): CommandJson => ({
  cmd: "load.add",
  kind: "force",
  target,
  value,
  direction: "-Z",
})
const same = <T>(value: T): Shared<T> => ({ kind: "same", value })

describe("sharedFields", () => {
  it("keeps equal values and marks differences Mixed", async () => {
    const s = await study([
      force("hole1", "500 N"),
      force("hole3", "500 N"),
      force("hole2", "2 kN"),
    ])
    const [a, b, c] = await s.items()
    if (!a || !b || !c) throw new Error("three forces")
    const two = sharedFields([a, b])
    expect(two).toMatchObject({ kind: "load", load: "force", value: same("500 N") })
    expect(two.suppressed).toEqual(same(false))
    expect(two.faces).toEqual({ kind: "mixed" })
    expect(sharedFields([a, b, c])).toMatchObject({ value: { kind: "mixed" } })
  })

  it("gives items of different kinds only what they all have", async () => {
    const s = await study([
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      force("hole1", "500 N"),
    ])
    const fields = sharedFields(await s.items())
    expect(fields.kind).toBe("different")
    expect(fields.faces).toEqual({ kind: "same", value: expect.any(Array) })
  })

  it("shows the faces when every item is on the same ones", async () => {
    const s = await study([force("hole3", "500 N"), force("hole3", "2 kN")])
    expect(sharedFields(await s.items()).faces.kind).toBe("same")
  })
})

describe("editing several items is one change", () => {
  it("sets a typed value on every item, and leaves a Mixed one alone", async () => {
    const s = await study([force("hole1", "500 N"), force("hole3", "2 kN")])
    const opened = await s.items()
    const fields = sharedFields(opened)
    if (fields.kind !== "load") throw new Error("two forces")
    // The draft of a Mixed field is Mixed: nothing to send.
    expect(bulkEdit(opened, draftOf(fields))).toBeNull()
    const command = bulkEdit(opened, { ...draftOf(fields), value: same("750 N") })
    if (command === null) throw new Error("a value was typed")
    const before = (await s.snap()).history.length
    const r = await s.c.execute(command, you)
    expect(r.ok).toBe(true)
    const after = await s.snap()
    expect(after.items.map((i) => (i.command as { value: string }).value)).toEqual([
      "750 N",
      "750 N",
    ])
    // One undo step takes it all back.
    expect(after.undoNext?.length).toBe(2)
    expect(after.history.length - before).toBe(2)
    await s.c.execute({ cmd: "history.undo" }, you)
    expect((await s.snap()).history.length).toBe(before)
  })

  it("keeps what an agent changed meanwhile in a field left alone", async () => {
    const s = await study([force("hole1", "500 N"), force("hole3", "500 N")])
    const opened = await s.items()
    const fields = sharedFields(opened)
    const [first] = opened
    if (fields.kind !== "load" || !first) throw new Error("two forces")
    await s.c.execute({ cmd: "item.update", id: first.id, patch: { value: "900 N" } }, claude)
    // Only Suppressed was changed here: the value is not sent.
    const command = bulkEdit(opened, { ...draftOf(fields), suppressed: same(true) })
    if (command === null) throw new Error("suppressed was set")
    await s.c.execute(command, you)
    const after = await s.snap()
    expect(after.items.map((i) => [(i.command as { value: string }).value, i.suppressed])).toEqual([
      ["900 N", true],
      ["500 N", true],
    ])
  })

  it("suppresses and deletes several items in one undo step each", async () => {
    const s = await study([
      force("hole1", "500 N"),
      force("hole3", "500 N"),
      { cmd: "support.add", kind: "fixed", target: "hole2" },
    ])
    const items = await s.items()
    const before = (await s.snap()).history.length
    const run = async (command: CommandJson | null) => {
      if (command === null) throw new Error("a change was expected")
      expect((await s.c.execute(command, you)).ok).toBe(true)
    }
    await run(bulkSuppress(items, true))
    expect((await s.snap()).items.every((i) => i.suppressed)).toBe(true)
    await run(bulkDelete(items.map((i) => i.id)))
    expect((await s.snap()).items).toEqual([])
    await s.c.execute({ cmd: "history.undo" }, you)
    expect((await s.snap()).items.every((i) => i.suppressed)).toBe(true)
    await s.c.execute({ cmd: "history.undo" }, you)
    expect((await s.snap()).history.length).toBe(before)
  })

  it("suppresses only the items not already suppressed", async () => {
    const s = await study([force("hole1", "500 N"), force("hole3", "500 N")])
    const [a] = await s.items()
    if (!a) throw new Error("a force")
    await s.c.execute({ cmd: "item.suppress", id: a.id, suppressed: true }, you)
    const command = bulkSuppress(await s.items(), true)
    expect(command?.cmd === "study.apply" && command.commands.length).toBe(1)
    await s.c.execute(
      { cmd: "item.suppress", id: (await s.items())[1]?.id ?? "", suppressed: true },
      you,
    )
    expect(bulkSuppress(await s.items(), true)).toBeNull()
  })
})
