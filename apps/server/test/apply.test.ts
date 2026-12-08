import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { StudySnapshot } from "@loadpath/contracts"
import { decodeCommandValue } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { createSession } from "../src/index.ts"
import { claude, example, fail, maya, newSession, ok, tempDir } from "./helpers.ts"

/*
 * study.apply folds setup commands in memory and commits once: all of them as one undo step, or
 * nothing at all.
 */

const SETUP = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole", normal: "+Z" } } },
  { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  { cmd: "study.set", targetSafetyFactor: 2 },
  { cmd: "mesh.set", size: "4 mm" },
] as const

const withPart = async (session = newSession()) => {
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  return session
}

/** The snapshot without what differs between two sessions doing the same thing (clock, counter). */
const comparable = (snap: StudySnapshot) => ({
  ...snap,
  session: null,
  version: 0,
  geometry: snap.geometry.status === "loaded" ? { ...snap.geometry, tessellation: null } : null,
  history: snap.history.map(({ at: _at, ...entry }) => entry),
  results: snap.results === null ? null : { stale: snap.results.stale },
  // What one undo or redo moves differs by design: a study.apply is one step of several entries.
  undoNext: null,
  redoNext: null,
})

describe("study.apply", () => {
  it("applies every command, records each as the author's, and answers with what was made", async () => {
    const session = await withPart()
    const reply = await ok(session, { cmd: "study.apply", commands: SETUP }, claude)
    const value = decodeCommandValue("study.apply", reply.value)
    if (Result.isFailure(value)) throw new Error(value.failure.message)
    expect(value.success.dryRun).toBe(false)
    expect(value.success.applied.map((a) => a.entry.cmd.cmd)).toEqual(SETUP.map((c) => c.cmd))
    expect(value.success.items.map((i) => i.id)).toEqual(["support-1", "load-1"])
    expect(value.success.selections.map((s) => s.name)).toEqual(["holes.mount"])
    expect(value.success.problems.filter((p) => p.severity === "error")).toEqual([])
    const history = session.snapshot().history
    expect(history.slice(-SETUP.length).every((h) => h.author.name === "Claude")).toBe(true)
    expect(reply.events.filter((e) => e.type === "command.applied")).toHaveLength(SETUP.length)
  })

  it("leaves the study and its history byte-identical when any command fails, naming it", async () => {
    const session = await withPart()
    await ok(session, { cmd: "material.assign", material: "steel-1018" })
    const before = JSON.stringify(session.snapshot())
    const error = await fail(
      session,
      {
        cmd: "study.apply",
        commands: [
          { cmd: "material.assign", material: "al-6061-t6" },
          { cmd: "support.add", kind: "fixed", target: "hole1" },
          { cmd: "item.remove", id: "load-99" },
          { cmd: "mesh.set", size: "2 mm" },
        ],
      },
      claude,
    )
    expect(error.code).toBe("ItemNotFound")
    expect(error.message).toMatch(/^commands\[2\] \(item\.remove\): /)
    expect(error.details).toMatchObject({ step: 2 })
    expect(JSON.stringify(session.snapshot())).toBe(before)
  })

  it("is one undo step: one history.undo restores the study as it was", async () => {
    const session = await withPart()
    const before = comparable(session.snapshot())
    await ok(session, { cmd: "study.apply", commands: SETUP }, claude)
    const undone = await ok(session, { cmd: "history.undo" })
    expect((undone.value as { entries: unknown[] }).entries).toHaveLength(SETUP.length)
    // The redo it leaves names the whole apply, as one step.
    expect(session.snapshot().redoNext).toHaveLength(SETUP.length)
    expect({ ...comparable(session.snapshot()), canRedo: false }).toEqual(before)
  })

  it("answers a dry run without changing anything", async () => {
    const session = await withPart()
    const before = JSON.stringify(session.snapshot())
    const reply = await ok(session, { cmd: "study.apply", commands: SETUP, dryRun: true }, claude)
    expect(reply.value).toMatchObject({
      dryRun: true,
      items: [{ id: "support-1" }, { id: "load-1" }],
    })
    expect(reply.events).toEqual([])
    expect(JSON.stringify(session.snapshot())).toBe(before)
  })

  it("is refused while a run is in progress, like every setup change", async () => {
    const session = await withPart()
    await ok(session, { cmd: "study.apply", commands: SETUP })
    const run = session.execute({ cmd: "study.run" }, maya)
    const busy = await fail(session, { cmd: "study.apply", commands: [SETUP[0]] }, claude)
    expect(busy.code).toBe("Busy")
    await run
  }, 300_000)
})

/** The solver decks a session wrote, by pass folder, read from its scratch folder. */
const decks = (scratch: string): string[] =>
  readdirSync(scratch, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".inp") && !f.includes("probe"))
    .toSorted()
    .map((f) => readFileSync(join(scratch, f), "utf8"))

/** A session with the part imported, whose scratch folder (and so its decks) the test can read. */
const freshSession = async () => {
  const scratch = tempDir("loadpath-fresh-scratch-")
  const session = createSession({ workDir: tempDir(), scratchDir: scratch })
  await withPart(session)
  return { session, scratch }
}

describe("an applied study equals the same commands sent one by one", () => {
  it("writes the same solver deck and shows the same snapshot", async () => {
    const batch = await freshSession()
    await ok(batch.session, { cmd: "study.apply", commands: SETUP })
    const single = await freshSession()
    for (const command of SETUP) await ok(single.session, command)

    expect(comparable(batch.session.snapshot())).toEqual(comparable(single.session.snapshot()))
    await ok(batch.session, { cmd: "study.run" })
    await ok(single.session, { cmd: "study.run" })
    const batchDecks = decks(batch.scratch)
    expect(batchDecks.length).toBeGreaterThan(0)
    expect(batchDecks).toEqual(decks(single.scratch))
    expect(comparable(batch.session.snapshot()).results).toEqual({ stale: false })
  }, 300_000)
})
