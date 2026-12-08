import type { UpdatePhase } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { type UpdateEvent, stepUpdate } from "../src/updates/machine.ts"

/*
 * The update's states as the app and agents see them: one union, one reducer. An event that does
 * not fit the state leaves it as it was, so a late progress report or a second "check" can never
 * move a ready update back into a download.
 */

const run = (from: UpdatePhase, events: readonly UpdateEvent[]): UpdatePhase[] => {
  const seen: UpdatePhase[] = []
  let phase = from
  for (const event of events) {
    phase = stepUpdate(phase, event)
    seen.push(phase)
  }
  return seen
}

const idle: UpdatePhase = { state: "idle", checkedAt: null }
const ready: UpdatePhase = { state: "ready", version: "0.2.0", asked: null }

describe("the update machine", () => {
  it("goes idle → checking → available → downloading → ready → restarting", () => {
    expect(
      run(idle, [
        { type: "check" },
        { type: "found", version: "0.2.0" },
        { type: "progress", percent: 12.6 },
        { type: "progress", percent: 100 },
        { type: "downloaded", version: "0.2.0" },
        { type: "restart" },
      ]).map((p) => p.state),
    ).toEqual(["checking", "available", "downloading", "downloading", "ready", "restarting"])
  })

  it("rounds and bounds the download's percent", () => {
    const [first, second] = run({ state: "available", version: "0.2.0" }, [
      { type: "progress", percent: 12.6 },
      { type: "progress", percent: 140 },
    ])
    expect(first).toEqual({ state: "downloading", version: "0.2.0", percent: 13 })
    expect(second).toEqual({ state: "downloading", version: "0.2.0", percent: 100 })
  })

  it("comes back to idle when the feed has nothing newer", () => {
    expect(
      run(idle, [{ type: "check" }, { type: "none", at: "2026-12-07T10:00:00.000Z" }]).at(-1),
    ).toEqual({ state: "idle", checkedAt: "2026-12-07T10:00:00.000Z" })
  })

  it("fails quietly from a check or a download, and checks again from there", () => {
    const failed = {
      type: "failed",
      error: "offline",
      retryAt: "2026-12-07T11:00:00.000Z",
    } as const
    expect(run(idle, [{ type: "check" }, failed]).at(-1)).toEqual({
      state: "failed",
      error: "offline",
      retryAt: "2026-12-07T11:00:00.000Z",
    })
    expect(
      run({ state: "downloading", version: "0.2.0", percent: 40 }, [failed, { type: "check" }]).map(
        (p) => p.state,
      ),
    ).toEqual(["failed", "checking"])
  })

  it("never checks or downloads again over an update that is ready or restarting", () => {
    for (const from of [ready, { state: "restarting", version: "0.2.0" } as const]) {
      expect(
        run(from, [
          { type: "check" },
          { type: "found", version: "0.3.0" },
          { type: "progress", percent: 50 },
          { type: "none", at: "2026-12-07T10:00:00.000Z" },
        ]),
      ).toEqual([from, from, from, from])
    }
    // A stray error leaves a ready update ready: it is on disk and installs on quit.
    expect(stepUpdate(ready, { type: "failed", error: "x", retryAt: "y" })).toEqual(ready)
  })

  it("a failed restart says so, and is tried again", () => {
    expect(
      stepUpdate(
        { state: "restarting", version: "0.2.0" },
        { type: "failed", error: "install failed", retryAt: "y" },
      ),
    ).toEqual({ state: "failed", error: "install failed", retryAt: "y" })
  })

  it("drops a download report that comes before anything was found", () => {
    for (const from of [idle, { state: "checking" } as const]) {
      expect(stepUpdate(from, { type: "progress", percent: 5 })).toEqual(from)
    }
  })

  it("restarts only from ready", () => {
    for (const from of [
      idle,
      { state: "checking" },
      { state: "available", version: "0.2.0" },
      { state: "downloading", version: "0.2.0", percent: 50 },
    ] as const)
      expect(stepUpdate(from, { type: "restart" })).toEqual(from)
  })

  it("keeps who asked for a restart until the person answers", () => {
    const at = "2026-12-07T10:00:00.000Z"
    const [asked, answered] = run(ready, [
      { type: "asked", by: "Claude", at },
      { type: "answered" },
    ])
    expect(asked).toEqual({ ...ready, asked: { by: "Claude", at } })
    expect(answered).toEqual(ready)
  })

  it("stays off whatever happens: a build that does not update never starts", () => {
    const off: UpdatePhase = { state: "off", reason: "Run from source." }
    expect(
      run(off, [{ type: "check" }, { type: "found", version: "0.2.0" }, { type: "restart" }]),
    ).toEqual([off, off, off])
  })
})
