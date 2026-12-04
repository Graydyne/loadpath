import { describe, expect, it } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { editorPick, tokensToSelector } from "../src/lib/selection"
import type { Author } from "@loadpath/contracts"
import { loadsOf } from "../src/lib/study-view"
import type { StudySnapshot } from "../src/protocol"

async function snapshot(c: MockSessionClient): Promise<StudySnapshot> {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

const you: Author = { kind: "human", name: "You" }

describe("editorPick", () => {
  it("starts an item editor from the item's current target", async () => {
    const c = new MockSessionClient()
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const) {
      expect((await c.execute(cmd, you)).ok).toBe(true)
    }
    const snap = await snapshot(c)
    const load = loadsOf(snap)[0]
    expect(load).toBeDefined()
    const pick = editorPick({ kind: "load", target: { edit: load?.id ?? "" } }, snap)
    expect(pick).toHaveLength(1)
    // Saving the editor unchanged keeps the same target.
    expect(tokensToSelector(pick)).toEqual("hole3")
  })

  it("starts a new item editor empty", async () => {
    const c = new MockSessionClient()
    await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)
    expect(editorPick({ kind: "fixture", target: { new: "fixed" } }, await snapshot(c))).toEqual([])
  })
})
