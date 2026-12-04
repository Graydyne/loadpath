import { it } from "@effect/vitest"
import { Effect } from "effect"
import { describe, expect } from "vitest"
import { modelCheck, stepsArbitrary } from "./model-check"

/*
 * Guard B: random orders of commands, runs, cancels, saves, reconnects and restarts through the
 * real session core and the web store, with the two sources of truth compared after every step.
 */

describe("the session and the web store agree", () => {
  it.live.prop(
    "under any order of person and agent commands, runs, cancels, saves, reconnects and restarts",
    [stepsArbitrary],
    ([steps]) => Effect.promise(() => modelCheck(steps)),
    { timeout: 120_000, arbitrary: { runs: 40 } },
  )

  // The orders that exposed the audit's live bugs, kept as fixed cases.
  it("a save with an agent's change landing during the write", async () => {
    await modelCheck(["save", "agentEdit", "settle"])
  })
  it("a server restart under a connected client", async () => {
    await modelCheck(["personEdit", "personEdit", "restart", "settle"])
  })
  it("Run again on fresh results", async () => {
    await modelCheck(["personRun", "settle", "personRun", "settle", "agentEdit", "agentRun"])
  })
  it("a sweep's progress", async () => {
    await modelCheck(["agentSweep", "settle"])
  })
  it("a cancel racing the end of a run", async () => {
    await modelCheck(["personRun", "cancel", "settle", "agentEdit", "personRun", "cancel"])
    expect(true).toBe(true)
  })
})
