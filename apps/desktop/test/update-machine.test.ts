import type { UpdatePhase } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { type UpdateEvent, stepUpdate } from "../src/updates/machine.ts"

/*
 * The update's states as the app and agents see them: one union, one reducer. An event that does
 * not fit the state leaves it as it was, so a late progress report or a second "check" can never
 * move a ready update back into a download, and nothing downloads until the person chooses Install.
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
const available: UpdatePhase = { state: "available", version: "0.2.0" }
const ready: UpdatePhase = { state: "ready", version: "0.2.0", asked: null }
const failed = { type: "failed", error: "offline", retryAt: "2026-12-07T11:00:00.000Z" } as const
const AT = "2026-12-07T10:00:00.000Z"

describe("the update machine", () => {
  it("goes idle → checking → available → (Install) downloading → ready → restarting", () => {
    expect(
      run(idle, [
        { type: "check" },
        { type: "found", version: "0.2.0" },
        { type: "download" },
        { type: "progress", percent: 12.6 },
        { type: "progress", percent: 100 },
        { type: "downloaded", version: "0.2.0" },
        { type: "restart" },
      ]).map((p) => p.state),
    ).toEqual([
      "checking",
      "available",
      "downloading",
      "downloading",
      "downloading",
      "ready",
      "restarting",
    ])
  })

  it("downloads nothing until the person chooses Install", () => {
    expect(stepUpdate(available, { type: "progress", percent: 30 })).toEqual(available)
    expect(stepUpdate(available, { type: "downloaded", version: "0.2.0" })).toEqual(available)
    expect(stepUpdate(available, { type: "download" })).toEqual({
      state: "downloading",
      version: "0.2.0",
      percent: 0,
    })
  })

  it("rounds and bounds the download's percent", () => {
    const [first, second] = run({ state: "downloading", version: "0.2.0", percent: 0 }, [
      { type: "progress", percent: 12.6 },
      { type: "progress", percent: 140 },
    ])
    expect(first).toEqual({ state: "downloading", version: "0.2.0", percent: 13 })
    expect(second).toEqual({ state: "downloading", version: "0.2.0", percent: 100 })
  })

  it("comes back to idle when the feed has nothing newer", () => {
    expect(run(idle, [{ type: "check" }, { type: "none", at: AT }]).at(-1)).toEqual({
      state: "idle",
      checkedAt: AT,
    })
  })

  it("a failed check knows no version; a failed download keeps the one it was getting", () => {
    expect(run(idle, [{ type: "check" }, failed]).at(-1)).toEqual({
      state: "failed",
      stage: "check",
      error: "offline",
      retryAt: "2026-12-07T11:00:00.000Z",
    })
    expect(stepUpdate({ state: "downloading", version: "0.2.0", percent: 40 }, failed)).toEqual({
      state: "failed",
      stage: "download",
      version: "0.2.0",
      error: "offline",
      retryAt: "2026-12-07T11:00:00.000Z",
    })
  })

  it("retries a failed download, and checks again after either failure", () => {
    const afterDownload: UpdatePhase = {
      ...failed,
      state: "failed",
      stage: "download",
      version: "0.2.0",
    }
    expect(stepUpdate(afterDownload, { type: "download" })).toEqual({
      state: "downloading",
      version: "0.2.0",
      percent: 0,
    })
    const afterCheck: UpdatePhase = { ...failed, state: "failed", stage: "check" }
    expect(stepUpdate(afterCheck, { type: "download" })).toEqual(afterCheck)
    for (const from of [afterDownload, afterCheck])
      expect(stepUpdate(from, { type: "check" })).toEqual({ state: "checking" })
  })

  it("skips only a version on offer", () => {
    expect(stepUpdate(available, { type: "skip", at: AT })).toEqual({
      state: "idle",
      checkedAt: AT,
    })
    for (const from of [
      ready,
      { state: "downloading", version: "0.2.0", percent: 5 },
      { state: "checking" },
    ] as const)
      expect(stepUpdate(from, { type: "skip", at: AT })).toEqual(from)
  })

  it("never checks or downloads again over an update that is ready or restarting", () => {
    for (const from of [ready, { state: "restarting", version: "0.2.0" } as const]) {
      expect(
        run(from, [
          { type: "check" },
          { type: "found", version: "0.3.0" },
          { type: "download" },
          { type: "progress", percent: 50 },
          { type: "none", at: AT },
        ]),
      ).toEqual([from, from, from, from, from])
    }
    // A stray error leaves a ready update ready: it is on disk and installs on quit.
    expect(stepUpdate(ready, failed)).toEqual(ready)
  })

  it("a failed restart says so, and Retry restarts again without downloading or checking", () => {
    const installFailed = stepUpdate(
      { state: "restarting", version: "0.2.0" },
      { type: "failed", error: "install failed", retryAt: "y" },
    )
    expect(installFailed).toEqual({
      state: "failed",
      stage: "install",
      version: "0.2.0",
      error: "install failed",
      retryAt: "y",
    })
    expect(stepUpdate(installFailed, { type: "restart" })).toEqual({
      state: "restarting",
      version: "0.2.0",
    })
    for (const event of [
      { type: "check" },
      { type: "download" },
      { type: "skip", at: AT },
    ] as const)
      expect(stepUpdate(installFailed, event)).toEqual(installFailed)
  })

  it("drops a download report that comes before anything was found", () => {
    for (const from of [idle, { state: "checking" } as const]) {
      expect(stepUpdate(from, { type: "progress", percent: 5 })).toEqual(from)
      expect(stepUpdate(from, { type: "download" })).toEqual(from)
    }
  })

  it("restarts only from ready", () => {
    for (const from of [
      idle,
      { state: "checking" },
      available,
      { state: "downloading", version: "0.2.0", percent: 50 },
    ] as const)
      expect(stepUpdate(from, { type: "restart" })).toEqual(from)
  })

  it("keeps who asked for a restart until the person answers", () => {
    const [asked, answered] = run(ready, [
      { type: "asked", by: "Claude", at: AT },
      { type: "answered" },
    ])
    expect(asked).toEqual({ ...ready, asked: { by: "Claude", at: AT } })
    expect(answered).toEqual(ready)
  })

  it("stays off whatever happens: a build that does not update never starts", () => {
    const off: UpdatePhase = { state: "off", reason: "Run from source." }
    expect(
      run(off, [
        { type: "check" },
        { type: "found", version: "0.2.0" },
        { type: "download" },
        { type: "restart" },
      ]),
    ).toEqual([off, off, off, off])
  })
})
