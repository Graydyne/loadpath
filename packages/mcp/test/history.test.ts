import { type SessionEvent, historyLabel } from "@loadpath/contracts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

let h: Harness
beforeAll(async () => {
  h = await connect()
  await h.call("geometry_import", { path: example("l-bracket") })
  // Three calls, so three undo steps: one study_apply call is one step.
  for (const command of [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "study.set", targetSafetyFactor: 2 },
    { cmd: "mesh.set", size: "fine" },
  ]) {
    await h.call("study_apply", { commands: [command] })
  }
})
afterAll(() => h.close())

describe("history_undo", () => {
  it("undoes several changes as one study change and names each", async () => {
    const events: SessionEvent[] = []
    const stop = h.session.subscribe((e) => events.push(e))
    const reply = await h.call("history_undo", { steps: 2 })
    stop()
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain("Changed mesh size: auto → fine")
    expect(reply.text).toContain("Set target safety factor 2")
    expect(events.filter((e) => e.type === "study.changed")).toHaveLength(1)
  })

  it("redoes through a history entry id", async () => {
    const reply = await h.call("history_undo", { redo: true, to: "h-4" })
    expect(reply.text).toMatch(/Redid:\n {2}h-3 .*\n {2}h-4 /)
    expect(h.session.snapshot().canRedo).toBe(false)
  })

  // The app's Undo menu says "Undo changed mesh size … (Claude)"; the agent reads the same words.
  it("names the next undo and redo as the app's menu does", async () => {
    const reply = await h.call("history_undo", {})
    const snap = h.session.snapshot()
    // Every change here is this agent's own, so the label names no other author.
    const me = snap.history[0]?.author ?? { kind: "agent", name: "test-client" }
    expect(reply.text).toContain(`Next: ${historyLabel("undo", snap.undoNext, me)}`)
    expect(reply.text).toContain(`; ${historyLabel("redo", snap.redoNext, me)}.`)
    await h.call("history_undo", { redo: true })
  })

  it("refuses steps and to together", async () => {
    const reply = await h.call("history_undo", { steps: 1, to: "h-2" })
    expect(reply.isError).toBe(true)
  })
})
