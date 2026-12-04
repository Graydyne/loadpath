import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { BRACKET_SETUP, type Harness, connect, example } from "./harness.ts"

/*
 * A run longer than the call may wait: the call answers "still running:", the run keeps going,
 * and results_summary (or study_run again) attaches to it instead of starting another.
 */

let h: Harness
let finished = 0
beforeAll(async () => {
  h = await connect({ waitMs: 200 })
  h.session.subscribe((e) => {
    if (e.type === "run.finished") finished += 1
  })
  await h.call("geometry_import", { path: example("l-bracket") })
  await h.call("study_apply", { commands: BRACKET_SETUP })
})
afterAll(() => h.close())

describe("long runs", () => {
  it("answers still running, keeps the run going, and hands its result to results_summary", async () => {
    const first = await h.call("study_run")
    expect(first.isError).toBe(false)
    expect(first.text).toMatch(/^still running: the study run is at /)
    expect(first.text).toContain("call results_summary")
    expect(h.session.snapshot().run.state).toBe("busy")

    const again = await h.call("study_run")
    expect(again.text).toMatch(/^still running:/)

    let reply = await h.call("results_summary")
    for (let i = 0; i < 600 && reply.text.startsWith("still running:"); i++) {
      reply = await h.call("results_summary")
    }
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/^(PASS|FAIL), quality /)
    expect(finished).toBe(1)
    expect(h.session.snapshot().run.state).toBe("idle")
  })

  it("answers study_run again from the up-to-date results, without solving", async () => {
    const again = await h.call("study_run")
    expect(again.text).toMatch(/^(PASS|FAIL), quality /)
    expect(finished).toBe(1)
  })

  it("cancels a run with study_cancel, and says there is nothing to cancel afterwards", async () => {
    // A changed study, so study_run solves again.
    await h.call("study_apply", { commands: [{ cmd: "mesh.set", size: "1.8 mm" }] })
    const started = await h.call("study_run")
    expect(started.text).toMatch(/^still running:/)
    const cancelled = await h.call("study_cancel")
    expect(cancelled.isError).toBe(false)
    expect(cancelled.text).toMatch(/^Cancelled the run/)
    let reply = await h.call("results_summary")
    for (let i = 0; i < 600 && reply.text.startsWith("still running:"); i++) {
      reply = await h.call("results_summary")
    }
    expect(reply.text).toContain("RunCancelled")
    expect(h.session.snapshot().run.state).toBe("idle")
    const nothing = await h.call("study_cancel")
    expect(nothing.isError).toBe(true)
    expect(nothing.text).toMatch(/^NothingToCancel: /)
    expect(nothing.text).toMatch(/\nRetry: never$/)
  })

  it("refuses a sweep over the user's limit with the limit and how to split it", async () => {
    const values = Array.from({ length: 30 }, (_, i) => `${100 + i * 10} N`)
    const reply = await h.call("study_sweep", {
      parameter: { item: "load-1", field: "value" },
      values,
    })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("SweepTooLarge")
    expect(reply.text).toContain("the limit is 25")
  })
})
