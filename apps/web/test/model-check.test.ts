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
  it("a proposal answered after another change dropped it", async () => {
    await modelCheck(["agentPropose", "settle", "personEdit", "personAccept", "agentAnswers"])
    await modelCheck([
      "agentPropose",
      "settle",
      "agentAnswers",
      "personAccept",
      "settle",
      "personRun",
    ])
    await modelCheck(["agentPropose", "settle", "personReject", "agentPropose", "personAccept"])
  })
  it("a panel's draft drawn across agent edits, runs and restarts, then cancelled", async () => {
    await modelCheck([
      "personDrafts",
      "agentEdit",
      "personRun",
      "restart",
      "settle",
      "personDrafts",
      "personCancels",
      "settle",
    ])
  })
  it("a direction picked on the part across agent edits and a restart, then cancelled", async () => {
    await modelCheck([
      "personPicksDirection",
      "agentEdit",
      "restart",
      "settle",
      "personPicksDirection",
      "personCancels",
      "settle",
    ])
  })
  it("a tab closed twice, closed while another opens, and switched to while it closes", async () => {
    await modelCheck(["agentOpensTab", "closeTwice", "settle", "closeTwice", "settle"])
    await modelCheck(["closeWhileOpening", "closeWhileOpening", "personEdit", "settle"])
    await modelCheck(["switchWhileClosing", "agentRun", "switchWhileClosing", "settle"])
  })
  it("a cancel racing the end of a run", async () => {
    await modelCheck(["personRun", "cancel", "settle", "agentEdit", "personRun", "cancel"])
    expect(true).toBe(true)
  })
})
