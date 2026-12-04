import type { SessionEvent } from "@loadpath/contracts"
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

  it("refuses steps and to together", async () => {
    const reply = await h.call("history_undo", { steps: 1, to: "h-2" })
    expect(reply.isError).toBe(true)
  })
})
