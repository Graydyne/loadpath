import { describe, expect, it } from "vitest"
import type { Author } from "@loadpath/contracts"
import { progressOf } from "@loadpath/contracts"
import { IDLE, reduceRun, runProgress, type Run, type RunEvent } from "../src/state/run"
import { summaryFixture, criteriaOf } from "../src/gallery/fixtures"
import { protocolViolation, type ExecError } from "../src/protocol/rpc"

const YOU: Author = { kind: "human", name: "You" }
const SUMMARY = summaryFixture({
  criteria: criteriaOf(2),
  sf: 5.41,
  vonMises: 51,
  displacement: 0.09,
})
const SOLVER: ExecError = protocolViolation("reply", "the solver stopped")
const BUSY: ExecError = { ...SOLVER, code: "Busy", retry: "safe", message: "A run is going." }

const requested: RunEvent = { type: "requested", by: YOU, at: 1000 }
const CLAUDE = { kind: "agent", name: "Claude" } as const
const meshing: RunEvent = {
  type: "progress",
  author: CLAUDE,
  progress: progressOf("meshing", 0.4),
  at: 2000,
}
const solving: RunEvent = {
  type: "progress",
  author: YOU,
  progress: progressOf("solving", 0.1),
  at: 5000,
}

/** The run after these events, starting idle. */
const after = (...events: readonly RunEvent[]): Run => events.reduce(reduceRun, IDLE)

describe("reduceRun", () => {
  it("runs a requested run through its progress to done", () => {
    expect(after(requested)).toEqual({ state: "running", progress: null, startedAt: 1000, by: YOU })
    expect(after(requested, meshing, solving)).toEqual({
      state: "running",
      progress: { progress: progressOf("solving", 0.1), at: 5000 },
      startedAt: 1000,
      by: YOU,
    })
    expect(after(requested, meshing, { type: "finished", summary: SUMMARY })).toEqual({
      state: "done",
      summary: SUMMARY,
    })
  })

  it("ends a failed run with its error, which the person can dismiss", () => {
    const failed = after(requested, meshing, { type: "failed", error: SOLVER })
    expect(failed).toEqual({ state: "failed", error: SOLVER })
    expect(runProgress(failed)).toBeNull()
    expect(reduceRun(failed, { type: "dismissed" })).toEqual(IDLE)
  })

  it("shows a refused run request as failed", () => {
    expect(after(requested, { type: "refused", error: BUSY, runRequest: true })).toEqual({
      state: "failed",
      error: BUSY,
    })
  })

  it("keeps a run going when a change is refused as Busy, or a second run is asked for", () => {
    const going = after(requested, meshing)
    expect(reduceRun(going, { type: "refused", error: BUSY, runRequest: false })).toBe(going)
    expect(
      [requested, { type: "refused", error: BUSY, runRequest: true } as const].reduce(
        reduceRun,
        going,
      ),
    ).toBe(going)
  })

  it("cancels a run without calling it a failure", () => {
    const cancelled = after(requested, meshing, { type: "cancelled" })
    expect(cancelled).toEqual({ state: "cancelled" })
    expect(reduceRun(cancelled, { type: "dismissed" })).toBe(cancelled)
  })

  it("starts over when run again after it is done", () => {
    const done = after(requested, meshing, { type: "finished", summary: SUMMARY })
    const again = reduceRun(done, { ...requested, at: 9000 })
    expect(again).toEqual({ state: "running", progress: null, startedAt: 9000, by: YOU })
    expect(reduceRun(again, solving)).toMatchObject({ state: "running", startedAt: 9000, by: YOU })
  })

  it("follows a run an agent started, credited to the author its progress events name", () => {
    const agents = after(meshing)
    expect(agents).toEqual({
      state: "running",
      progress: { progress: progressOf("meshing", 0.4), at: 2000 },
      startedAt: 2000,
      by: CLAUDE,
    })
    expect(reduceRun(agents, { type: "finished", summary: SUMMARY }).state).toBe("done")
  })

  // State-machine audit #3: a Run answered from fresh results emitted nothing, so this client's
  // run stayed "running" forever and the agent's next run was credited to the person.
  it("ends a requested run the session answered from results it already had", () => {
    expect(after(requested, { type: "alreadyFresh", summary: SUMMARY })).toEqual({
      state: "done",
      summary: SUMMARY,
    })
    // A run that is going is not this answer's: it carries on.
    expect(after(requested, meshing, { type: "alreadyFresh", summary: SUMMARY }).state).toBe(
      "running",
    )
  })

  it("ends a run whose job ended, even when its finish was missed", () => {
    expect(after(requested, meshing, { type: "jobEnded", kind: "run" })).toEqual(IDLE)
    expect(after(requested, { type: "jobEnded", kind: "run" })).toEqual(IDLE)
    expect(after(requested, meshing, { type: "jobEnded", kind: "import" }).state).toBe("running")
    const done = after(requested, meshing, { type: "finished", summary: SUMMARY })
    expect(reduceRun(done, { type: "jobEnded", kind: "run" })).toBe(done)
  })
})
