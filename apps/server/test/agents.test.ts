import type { SessionEvent } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { answer, claude, example, fail, maya, newSession, ok } from "./helpers.ts"

const codex = { kind: "agent", name: "Codex" } as const

const watch = (session: ReturnType<typeof newSession>) => {
  const events: SessionEvent[] = []
  session.subscribe((e) => events.push(e))
  return events
}

describe("pausing agents", () => {
  it("rejects agent commands while paused, keeps people working, and only a person resumes", async () => {
    const session = newSession()
    const events = watch(session)
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") }, claude)
    const paused = await ok(session, { cmd: "agents.pause", paused: true }, maya)
    expect(paused.value).toEqual({ paused: true, connected: [] })
    expect(events.at(-1)).toEqual({ type: "agents.paused", paused: true, by: maya })
    expect(session.snapshot().agents.paused).toBe(true)

    const refused = await fail(session, { cmd: "geometry.query" }, claude)
    expect(refused.code).toBe("AgentsPaused")
    expect(refused.fix).toMatch(/wait/i)
    expect(refused.fix).toMatch(/ask the user/i)
    expect((await fail(session, { cmd: "agents.pause", paused: false }, claude)).code).toBe(
      "AgentsPaused",
    )
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" }, maya)

    await ok(session, { cmd: "agents.pause", paused: false }, maya)
    await ok(session, { cmd: "geometry.query" }, claude)
    // An agent cannot pause the others either.
    expect((await fail(session, { cmd: "agents.pause", paused: true }, claude)).code).toBe(
      "InvalidCommand",
    )
    expect(events.filter((e) => e.type === "agents.paused")).toHaveLength(2)
  })

  it("lists the agents on live connections, once each, until their connection closes", async () => {
    // One frozen clock: every agent is first seen in the same millisecond, so the order must come
    // from arrival, not from timestamps (ties used to fall back to name order).
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"))
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const session = newSession()
    const events = watch(session)
    const first = session.connect()
    const second = session.connect()
    await first.execute({ cmd: "study.check" }, claude)
    await first.execute({ cmd: "study.check" }, claude)
    await second.execute({ cmd: "study.check" }, codex)
    await second.execute({ cmd: "study.check" }, maya)
    expect(session.snapshot().agents.connected.map((a) => a.name)).toEqual(["Claude", "Codex"])
    expect(events.filter((e) => e.type === "agents.connected")).toHaveLength(2)

    // The same agent on two connections stays until both close.
    const third = session.connect()
    await third.execute({ cmd: "study.check" }, claude)
    first.close()
    // Claude is now connected since its newer connection: listed after Codex.
    expect(session.snapshot().agents.connected.map((a) => a.name)).toEqual(["Codex", "Claude"])
    second.close()
    third.close()
    expect(session.snapshot().agents.connected).toEqual([])
    expect(events.at(-1)).toEqual({ type: "agents.connected", connected: [] })
  })
})

describe("command.read", () => {
  it("says who looked at which faces, without a new snapshot", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    const version = session.snapshot().version
    const events = watch(session)
    const queried = await ok(session, { cmd: "geometry.query", query: { kind: "hole" } }, claude)
    const read = queried.events.find((e) => e.type === "command.read")
    expect(read).toMatchObject({ type: "command.read", cmd: "geometry.query", author: claude })
    expect(read?.type === "command.read" && read.faces.length).toBeGreaterThan(0)
    expect(events).toEqual(queried.events)
    expect(session.snapshot().version).toBe(version)
  })
})

describe("history moves and who set things", () => {
  it("undoes several changes as one study change, and redoes up to an entry", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "study.set", targetSafetyFactor: 2 })
    await ok(session, { cmd: "mesh.set", size: "fine" })
    const ids = session.snapshot().history.map((h) => h.id)
    const events = watch(session)

    const to = ids[1]
    if (to === undefined) throw new Error("the study has no second step")
    const undone = await answer(session, { cmd: "history.undo", to })
    expect(events.filter((e) => e.type === "study.changed")).toHaveLength(1)
    expect(undone.entries.map((e) => e.id)).toEqual([ids[3], ids[2], ids[1]])
    expect(session.snapshot().material).toBeNull()

    await ok(session, { cmd: "history.redo", to: ids[2] })
    expect(session.snapshot().analysis).toMatchObject({ criteria: { targetSafetyFactor: 2 } })
    expect(session.snapshot().canRedo).toBe(true)
    expect((await fail(session, { cmd: "history.undo", steps: 9 })).code).toBe("NothingToUndo")
    expect(session.snapshot().analysis).toMatchObject({ criteria: { targetSafetyFactor: 2 } })
  })

  it("shows who set the material and each named set, and clears criteria with null", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" }, claude)
    await ok(session, { cmd: "selection.name", name: "holes.all", target: { names: ["hole1"] } })
    await ok(session, { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "1 mm" })
    await ok(session, { cmd: "study.set", targetSafetyFactor: null })
    const snap = session.snapshot()
    expect(snap.material?.createdBy).toEqual(claude)
    expect(snap.selections[0]?.createdBy).toEqual(maya)
    expect(snap.analysis).toEqual({
      type: "static",
      criteria: { targetSafetyFactor: null, maxDisplacement: { value: 1, text: "1 mm" } },
    })
    expect(snap.history.at(-1)?.sentence).toBe("Maya (human): Cleared target safety factor (was 2)")
  })
})
