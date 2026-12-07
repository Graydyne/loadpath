import { describe, expect, it } from "vitest"
import type { Author, FaceId } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { NEW_PATCH, patchTarget } from "../src/lib/patch"
import { editorPatch, editorPick } from "../src/lib/selection"
import { supportsOf } from "../src/lib/study-view"
import type { StudySnapshot } from "../src/protocol"

/*
 * The fixture and load panels' patch: what they send, and that editing an existing patch item
 * starts from its face and its patch and sends the same target back.
 */

const you: Author = { kind: "human", name: "You" }

async function session(...commands: readonly unknown[]) {
  const c = new MockSessionClient()
  for (const cmd of [{ cmd: "geometry.import", path: "l-bracket.step" }, ...commands]) {
    const r = await c.execute(cmd as never, you)
    if (!r.ok) throw new Error(r.error.message)
  }
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return { client: c, snap: r.snapshot as StudySnapshot }
}

const PATCH = { patch: { on: "face.bottom", center: [30, 10, 0], radius: "4 mm" } } as const

describe("the panels' patch", () => {
  it("waits for one face and a centre, then sends a patch the session takes", async () => {
    const { client, snap } = await session()
    const bottom = { kind: "name", name: "face.bottom", faces: ["f1" as FaceId] } as const
    expect(patchTarget(NEW_PATCH, [])).toEqual({
      reason: "A patch goes on one flat face: pick just one.",
    })
    expect(patchTarget(NEW_PATCH, [bottom])).toEqual({
      reason: "Click a point on the face for the patch's centre.",
    })
    const edit = { ...NEW_PATCH, center: [30, 10, 0] as const, radius: "4 mm", picking: false }
    const sent = patchTarget({ ...edit, center: [30, 10, 0] }, [bottom])
    expect(sent).toEqual({ target: PATCH })
    expect(patchTarget({ ...edit, center: [30, 10, 0], radius: "4" }, [bottom])).toEqual({
      reason: "Fix the patch's radius.",
    })
    expect(snap.geometry.status).toBe("loaded")
    const added = await client.execute({ cmd: "support.add", kind: "fixed", target: PATCH }, you)
    expect(added.ok).toBe(true)
  })

  it("edits an existing patch from its face and patch, and sends it back unchanged", async () => {
    const { snap } = await session({ cmd: "support.add", kind: "fixed", target: PATCH })
    const [support] = supportsOf(snap)
    if (support === undefined) throw new Error("no support")
    const editor = { kind: "fixture", target: { edit: support.id } } as const
    const pick = editorPick(editor, snap)
    expect(pick.map((t) => (t.kind === "name" ? t.name : t.face))).toEqual(["face.bottom"])
    const patch = editorPatch(editor, snap)
    if (patch === null) throw new Error("no patch")
    expect(patch).toMatchObject({ shape: "disc", radius: "4 mm", picking: false })
    expect(patchTarget(patch, pick)).toEqual({ target: PATCH })
  })
})
