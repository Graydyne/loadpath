import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { MarkupSnapshot } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import {
  answer,
  EXAMPLES,
  FACE_ID,
  claude,
  example,
  fail,
  newSession,
  ok,
  tempDir,
  valueOf,
} from "./helpers.ts"
import { Schema } from "effect"

/*
 * WB-markups acceptance: review notes beside the study. A note on a hole follows it through a
 * re-import that moves it; a deleted feature's note reads gone; a reject needs a reason; notes
 * never enter the study's history or undo stack; and they live in their own file beside the
 * study, written whole, and come back when the study is opened. The edited parts are
 * examples/rematch/*, made by examples/make_parts.py: hole3 is the mount hole at x = 45 that
 * l-bracket--hole-moved puts at x = 40, hole2 the load hole l-bracket--hole-removed leaves out.
 */

const edited = (name: string) => join(EXAMPLES, "rematch", `${name}.step`)

const bracket = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, {
    cmd: "load.add",
    kind: "bearing",
    target: "hole2",
    value: "500 N",
    direction: "-Z",
  })
  return session
}

type Session = Awaited<ReturnType<typeof bracket>>

const add = async (session: Session, text: string, on: unknown, author: unknown = claude) =>
  valueOf("markup.add", await ok(session, { cmd: "markup.add", text, on }, author)).markup

const list = async (session: Session): Promise<readonly MarkupSnapshot[]> =>
  (await answer(session, { cmd: "markup.list" })).markups

const note = async (session: Session, id: string) => (await list(session)).find((m) => m.id === id)

describe("a note on a hole", () => {
  it("survives a re-import that moves the hole, and says where it is now", async () => {
    const session = await bracket()
    const added = await add(session, "Is the edge distance enough?", "hole3")
    expect(added.anchor).toMatchObject({ on: "part", status: "anchored" })
    expect(added.anchor.was).toMatch(/hole/)

    await ok(session, { cmd: "geometry.import", path: edited("l-bracket--hole-moved") })
    const moved = await note(session, added.id)
    expect(moved?.anchor).toMatchObject({ on: "part", status: "moved", was: added.anchor.was })
    if (moved?.anchor.status !== "moved") throw new Error("the note did not move with its hole")
    expect(moved.anchor.at[0]).toBeCloseTo(40, 0)
    expect(moved.anchor.at[1]).toBeCloseTo(25, 0)
    expect(JSON.stringify(moved)).not.toMatch(FACE_ID)
  })

  it("reads gone when its feature was deleted, naming what it was on", async () => {
    const session = await bracket()
    const onHole = await add(session, "Bearing here", "hole2")
    const onLoad = await add(session, "Who chose 500 N?", "load-1")
    await ok(session, { cmd: "geometry.import", path: edited("l-bracket--hole-removed") })
    expect((await note(session, onHole.id))?.anchor).toEqual({
      on: "part",
      status: "gone",
      was: onHole.anchor.was,
    })
    expect((await note(session, onLoad.id))?.anchor).toMatchObject({ on: "item", status: "gone" })
    expect(onHole.anchor.was).toMatch(/hole/)
    expect(onHole.anchor.was).not.toMatch(FACE_ID)
  })
})

describe("deciding a note", () => {
  it("needs a reason to reject, and none to resolve", async () => {
    const session = await bracket()
    const added = await add(session, "Use 6061?", "load-1")
    const bare = await fail(session, { cmd: "markup.reject", id: added.id })
    expect(bare.code).toBe("InvalidCommand")
    expect(bare.message).toMatch(/reason/)
    await ok(session, { cmd: "markup.reject", id: added.id, reason: "The spec says so." })
    expect((await note(session, added.id))?.state).toMatchObject({
      status: "rejected",
      reason: "The spec says so.",
    })
    await ok(session, { cmd: "markup.reopen", id: added.id })
    await ok(session, { cmd: "markup.resolve", id: added.id })
    expect((await note(session, added.id))?.state.status).toBe("resolved")
  })

  it("refuses a note on the results before there are any", async () => {
    const session = await bracket()
    expect((await fail(session, { cmd: "markup.add", text: "x", on: "weakest" })).code).toBe(
      "NoResults",
    )
  })
})

describe("notes and the study", () => {
  it("never enter the study's history or undo stack, nor mark it unsaved", async () => {
    const session = await bracket()
    const before = session.snapshot()
    const added = await add(session, "Check", "hole1")
    await ok(session, { cmd: "markup.reply", id: added.id, text: "Checked." })
    await ok(session, { cmd: "markup.resolve", id: added.id })
    const after = session.snapshot()
    expect(after.history).toEqual(before.history)
    expect(after.revision).toBe(before.revision)
    expect(after.canRedo).toBe(false)
    expect(after.markups.map((m) => m.id)).toEqual([added.id])
    // Undo takes back the last study change (the load), never a note.
    await ok(session, { cmd: "history.undo" })
    expect(session.snapshot().items).toEqual([])
    expect(session.snapshot().markups.map((m) => m.state.status)).toEqual(["resolved"])
  })

  it("live in their own file beside the study, written whole, and come back on open", async () => {
    const dir = tempDir()
    const session = await bracket()
    await add(session, "Before the first save", "hole1")
    await ok(session, { cmd: "study.save", path: join(dir, "bracket.loadpath.json") })
    const file = join(dir, "bracket.loadpath.markups.json")
    expect(existsSync(file)).toBe(true)
    await add(session, "After the save", "load-1")
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([])
    const saved = Schema.decodeSync(
      Schema.fromJsonString(
        Schema.Struct({ markups: Schema.Array(Schema.Struct({ id: Schema.String })) }),
      ),
    )(readFileSync(file, "utf8"))
    expect(saved.markups.map((m) => m.id)).toEqual(["note-1", "note-2"])
    expect(readFileSync(join(dir, "bracket.loadpath.json"), "utf8")).not.toContain("note-1")

    const reopened = newSession()
    await ok(reopened, { cmd: "study.open", path: join(dir, "bracket.loadpath.json") })
    expect((await list(reopened)).map((m) => [m.id, m.anchor.status])).toEqual([
      ["note-1", "anchored"],
      ["note-2", "anchored"],
    ])
    const listed = await answer(reopened, { cmd: "markup.list" })
    expect(listed.file).toBe(file)
  })
})
