import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { StudySnapshotSchema, decodeCommandValue } from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { claude, example, fail, maya, newSession, ok, tempDir } from "./helpers.ts"

describe("session: commands without a solve", () => {
  it("rejects malformed input with an actionable error", async () => {
    const session = newSession()
    const unknown = await fail(session, { cmd: "load.ad", kind: "force" })
    expect(unknown.code).toBe("UnknownCommand")
    expect(unknown.message).toContain("load.add")
    const bareNumber = await fail(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: 500,
      direction: "-Z",
    })
    expect(bareNumber.code).toBe("InvalidCommand")
    const author = await fail(session, { cmd: "study.check" }, { kind: "robot", name: "x" })
    expect(author.code).toBe("InvalidAuthor")
  })

  it("imports a part, records who did what, and answers geometry queries in words", async () => {
    const session = newSession()
    const events: string[] = []
    session.subscribe((e) => events.push(e.type))
    const imported = await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    const importEvents = ["command.applied", "geometry.changed", "job.ended"]
    expect(imported.events.map((e) => e.type)).toEqual(importEvents)
    expect(events).toEqual(importEvents)

    // A top-level "query" is what agents write first; it means target: {query}.
    const holes = await ok(session, {
      cmd: "geometry.query",
      query: { kind: "hole", diameter: "6.5 mm ± 0.1 mm" },
    })
    const matches = (
      holes.value as { matches: { name: string; diameter: number; centroid: number[] }[] }
    ).matches
    expect(matches.map((m) => m.name)).toEqual(["hole1", "hole3"])
    expect(matches[0]?.diameter).toBeCloseTo(6.5, 6)

    await ok(
      session,
      {
        cmd: "selection.name",
        name: "holes.mount",
        target: { query: { kind: "hole", diameter: "6.5 mm ± 0.1 mm" } },
      },
      claude,
    )
    const snap = session.snapshot()
    expect(snap.geometry.status).toBe("loaded")
    if (snap.geometry.status !== "loaded") return
    expect(snap.geometry.tessellation?.triangles).toBeGreaterThan(100)
    expect(snap.selections[0]?.members.map((m) => m.label)).toEqual(["hole1", "hole3"])
    expect(snap.history.map((h) => h.sentence)).toEqual([
      `Maya (human): Imported geometry ${example("l-bracket")}`,
      "Claude (agent): Named a set of faces: the left hole in the base and the right hole in the base",
    ])
    const blob = session.blob(snap.geometry.tessellation?.faceIds ?? "")
    expect(blob?.meta.dtype).toBe("uint32")
    expect(blob?.meta.length).toBe(snap.geometry.tessellation?.triangles)
  })

  it("tells watchers and the caller when undo or redo replaces the study", async () => {
    const session = newSession()
    await ok(session, { cmd: "study.set", targetSafetyFactor: 2 })
    const watched: unknown[] = []
    session.subscribe((e) => watched.push(e))
    const undone = await ok(session, { cmd: "history.undo" })
    const redone = await ok(session, { cmd: "history.redo" })
    const set = [expect.objectContaining({ cmd: { cmd: "study.set", targetSafetyFactor: 2 } })]
    expect(undone.events).toEqual([
      { type: "study.changed", reason: "undo", by: maya, entries: set },
    ])
    expect(redone.events).toEqual([
      { type: "study.changed", reason: "redo", by: maya, entries: set },
    ])
    expect(watched).toEqual([...undone.events, ...redone.events])
  })

  it("refuses to run without supports, returning the check problems", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    })
    const error = await fail(session, { cmd: "study.run" })
    expect(error.code).toBe("CheckFailed")
    expect(error.message).toMatch(/nothing holds the part/i)
    const problems = (error.details as { problems: { code: string }[] }).problems
    expect(problems.map((p) => p.code)).toContain("NoSupports")
    expect(session.snapshot().results).toBeNull()
  })

  it("undoes and redoes study changes, and says what it undid", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "hole1", name: "Bolt" })
    expect(session.snapshot().items.map((i) => i.id)).toEqual(["support-1"])

    const undone = await ok(session, { cmd: "history.undo" })
    expect((undone.value as { sentence: string }).sentence).toBe(
      "Maya (human): Added Bolt: fixed support on the left hole in the base",
    )
    expect(session.snapshot().items).toEqual([])
    expect(session.snapshot().canRedo).toBe(true)

    await ok(session, { cmd: "history.redo" })
    const items = session.snapshot().items
    expect(items.map((i) => [i.id, i.name, i.sentence])).toEqual([
      ["support-1", "Bolt", "Fixed support on the left hole in the base “Bolt”"],
    ])
    expect(items[0]?.createdBy).toEqual(maya)

    await ok(session, { cmd: "history.undo" })
    await ok(session, { cmd: "history.undo" })
    await ok(session, { cmd: "history.undo" })
    expect(session.snapshot().geometry.status).toBe("none")
    const nothing = await fail(session, { cmd: "history.undo" })
    expect(nothing.code).toBe("NothingToUndo")
  })

  // Undo and redo say what they will move before you press them (Excalidraw's history, named).
  it("names the next undo and redo, and tells every client who moved what", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
    const added = session.snapshot()
    expect(added.redoNext).toBeNull()
    expect(added.undoNext?.map((e) => [e.author.name, e.change])).toEqual([
      ["Claude", added.history.at(-1)?.change],
    ])

    const events: unknown[] = []
    session.subscribe((e) => events.push(e))
    await ok(session, { cmd: "history.undo" })
    const undone = session.snapshot()
    // The step undo took back is now the one redo would replay.
    expect(undone.redoNext).toEqual(added.undoNext)
    expect(undone.undoNext?.map((e) => e.cmd.cmd)).toEqual(["geometry.import"])
    const moved = events.find(
      (
        e,
      ): e is { type: "study.changed"; by: unknown; entries: { id: string; sentence: string }[] } =>
        (e as { type: string }).type === "study.changed",
    )
    expect(moved?.by).toEqual(maya)
    expect(moved?.entries.map((e) => [e.id, e.sentence])).toEqual(
      added.undoNext?.map((e) => [e.id, e.change]),
    )

    await ok(session, { cmd: "history.redo" })
    expect(session.snapshot().undoNext).toEqual(added.undoNext)
    expect(session.snapshot().redoNext).toBeNull()
  })

  it("makes one undo step of a study.apply, and names all of it", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    for (const target of ["hole1", "hole2", "hole3"])
      await ok(session, { cmd: "support.add", kind: "fixed", target })
    const ids = session.snapshot().items.map((i) => i.id)
    const before = session.snapshot().history.length
    await ok(session, {
      cmd: "study.apply",
      commands: ids.map((id) => ({ cmd: "item.remove", id })),
    })
    expect(session.snapshot().items).toEqual([])
    expect(session.snapshot().undoNext?.length).toBe(3)
    await ok(session, { cmd: "history.undo" })
    expect(session.snapshot().items.map((i) => i.id)).toEqual(ids)
    expect(session.snapshot().history.length).toBe(before)
  })

  it("starts over with study.new and removes named sets, both undoable", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, {
      cmd: "selection.name",
      name: "holes.mount",
      target: { query: { kind: "holes" } },
    })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" })
    expect((await fail(session, { cmd: "selection.remove", name: "holes.mount" })).code).toBe(
      "SelectionInUse",
    )

    const cleared = await ok(session, { cmd: "study.new" }, claude)
    expect(Result.isSuccess(decodeCommandValue("study.new", cleared.value))).toBe(true)
    const snap = session.snapshot()
    expect([snap.items, snap.selections, snap.material]).toEqual([[], [], null])
    expect(snap.geometry.status).toBe("loaded")
    expect(snap.history.at(-1)?.sentence).toBe(
      "Claude (agent): Started a new study on the same part",
    )

    await ok(session, { cmd: "history.undo" })
    expect(session.snapshot().items.map((i) => i.id)).toEqual(["support-1"])
    await ok(session, { cmd: "item.remove", id: "support-1" })
    await ok(session, { cmd: "selection.remove", name: "holes.mount" })
    expect(session.snapshot().selections).toEqual([])
  })

  it("sends a snapshot that decodes with the contracts schema, field for field", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "hole1" })
    const wire: unknown = JSON.parse(JSON.stringify(session.snapshot()))
    const decoded = Schema.decodeUnknownResult(StudySnapshotSchema)(wire, {
      onExcessProperty: "error",
    })
    expect(Result.isSuccess(decoded)).toBe(true)
  })

  it("saves and reopens a study, re-matching its selections to the re-imported geometry", async () => {
    const dir = tempDir()
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, {
      cmd: "selection.name",
      name: "holes.mount",
      target: { query: { kind: "hole", diameter: "6.5 mm ± 0.1 mm" } },
    })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" }, claude)
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    })
    const file = join(dir, "bracket.loadpath.json")
    const saved = await ok(session, { cmd: "study.save", path: file })
    expect((saved.value as { path: string }).path).toBe(file)
    const text = await readFile(file, "utf8")
    // The geometry path is stored relative to the study file, so the folder can move.
    expect(JSON.parse(text).geometry.path).not.toMatch(/^\//)

    const reopened = newSession()
    const events: string[] = []
    reopened.subscribe((e) => events.push(e.type))
    const opened = await ok(reopened, { cmd: "study.open", path: file })
    const value = opened.value as {
      geometry: string
      rematch: { matched: unknown[]; lost: unknown[] }
    }
    expect(value.geometry).toBe("loaded")
    expect(value.rematch.lost).toEqual([])
    expect(value.rematch.matched.length).toBeGreaterThan(0)
    expect(events).toEqual([
      "study.changed",
      "geometry.changed",
      "selection.rematched",
      "job.ended",
    ])
    expect(opened.events).toContainEqual({ type: "study.changed", reason: "open" })

    const snap = reopened.snapshot()
    expect(snap.file).toBe(file)
    expect(snap.items.map((i) => [i.id, i.status, i.createdBy.kind])).toEqual([
      ["support-1", "ok", "agent"],
      ["load-1", "ok", "human"],
    ])
    expect(snap.problems.filter((p) => p.severity === "error")).toEqual([])
    expect(snap.history.length).toBe(5)
    // The file's history is a record: undo says why it cannot take those changes back.
    const undo = await fail(reopened, { cmd: "history.undo" })
    expect(undo.code).toBe("NothingToUndo")
    expect(undo.message).toBe(
      "Changes saved before the study was opened can't be undone, and none has been made since.",
    )
    expect(undo.fix).toContain("item.update")
    // Saving again without a path writes the same bytes.
    await ok(reopened, { cmd: "study.save" })
    expect(await readFile(file, "utf8")).toBe(text)
  })

  it("enforces the sweep size limit before running anything", async () => {
    const session = newSession({ sweepLimit: 3 })
    const error = await fail(session, {
      cmd: "study.sweep",
      parameter: { item: "load-1", field: "value" },
      values: ["100 N", "200 N", "300 N", "400 N"],
    })
    expect(error.code).toBe("SweepTooLarge")
    expect(error.message).toBe("This sweep has 4 runs; the limit is 3.")
    expect(session.snapshot().sweepLimit).toBe(3)
  })

  it("asks for a run before reporting results", async () => {
    const session = newSession()
    expect((await fail(session, { cmd: "results.summary" })).code).toBe("NoResults")
    expect((await fail(session, { cmd: "results.probe", at: [0, 0, 0] })).code).toBe("NoResults")
  })
})
