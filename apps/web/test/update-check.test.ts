import type { CheckAnswer, UpdateView } from "@loadpath/contracts"
import { afterEach, describe, expect, it } from "vitest"
import type { DesktopBridge } from "../src/client/desktop-bridge"
import { checkNotice, checkRow } from "../src/lib/update-check"
import { checkForUpdates, useDesktop } from "../src/state/desktop-store"

/*
 * Check for Updates where the person asked: Settings' row (idle, checking, up to date, available,
 * failed), the palette's notice, and one check however often it is pressed.
 */

const at = (update: UpdateView["update"]): UpdateView => ({ running: "0.1.10", update })
const IDLE = at({ state: "idle", checkedAt: null })
const OFF = at({ state: "off", reason: "Loadpath updates itself on macOS only, for now." })
const answered = (answer: CheckAnswer) => ({ state: "answered", answer }) as const
const FAILED = "Couldn't reach the update server. Check your connection and try again."

describe("Settings' version row", () => {
  it("shows the version with Check for updates", () => {
    expect(checkRow(IDLE, { state: "idle" })).toEqual({
      text: "Loadpath 0.1.10",
      action: { kind: "check", label: "Check for updates", disabled: false },
    })
  })

  it("reads Checking… and cannot be pressed while any check runs", () => {
    const checking = { kind: "check", label: "Checking…", disabled: true }
    expect(checkRow(IDLE, { state: "checking" }).action).toEqual(checking)
    // The app's own scheduled check counts too: a press would only join it.
    expect(checkRow(at({ state: "checking" }), { state: "idle" }).action).toEqual(checking)
  })

  it("says when this is the latest version", () => {
    expect(checkRow(IDLE, answered({ state: "latest", running: "0.1.10" }))).toEqual({
      text: "Loadpath 0.1.10 is the latest version.",
      action: null,
    })
  })

  it("offers an update found as the title bar's button does, with its action", () => {
    const available = at({ state: "available", version: "0.2.0" })
    expect(checkRow(available, answered({ state: "available", version: "0.2.0" }))).toEqual({
      text: "Loadpath 0.2.0 is available.",
      action: { kind: "update", action: "install", label: "Install" },
    })
    const ready = at({ state: "ready", version: "0.2.0", asked: null })
    expect(checkRow(ready, { state: "idle" }).action).toEqual({
      kind: "update",
      action: "restart",
      label: "Restart",
    })
  })

  it("says a failed check in plain words, and offers to try again", () => {
    expect(checkRow(IDLE, answered({ state: "failed", error: FAILED }))).toEqual({
      text: FAILED,
      action: { kind: "check", label: "Try again", disabled: false },
    })
  })

  it("offers only Download from GitHub where Loadpath does not update itself", () => {
    expect(checkRow(OFF, answered({ state: "download", version: "0.2.0" }))).toEqual({
      text: "Loadpath 0.2.0 is available.",
      action: {
        kind: "download",
        label: "Download from GitHub",
        url: "https://github.com/Graydyne/loadpath/releases/tag/v0.2.0",
      },
    })
    expect(checkRow(OFF, answered({ state: "latest", running: "0.1.10" })).text).toBe(
      "Loadpath 0.1.10 is the latest version.",
    )
  })
})

describe("the palette's notice", () => {
  it("is one line with at most one action", () => {
    expect(checkNotice({ state: "latest", running: "0.1.10" }, IDLE)).toEqual({
      tone: "info",
      message: "Loadpath 0.1.10 is the latest version.",
      action: null,
    })
    expect(checkNotice({ state: "failed", error: FAILED }, IDLE)).toEqual({
      tone: "error",
      message: FAILED,
      action: null,
    })
    expect(checkNotice({ state: "download", version: "0.2.0" }, OFF).action).toMatchObject({
      kind: "download",
      label: "Download from GitHub",
    })
    expect(
      checkNotice(
        { state: "available", version: "0.2.0" },
        at({ state: "available", version: "0.2.0" }),
      ).action,
    ).toEqual({ kind: "update", action: "install", label: "Install" })
  })
})

describe("pressing Check for updates", () => {
  afterEach(() => useDesktop.setState({ bridge: null, updateCheck: { state: "idle" } }))

  it("starts one check however often it is pressed while it runs", async () => {
    let checks = 0
    let answer: ((a: CheckAnswer) => void) | undefined
    const bridge = {
      updates: {
        check: () => {
          checks += 1
          return new Promise<CheckAnswer>((resolve) => {
            answer = resolve
          })
        },
      },
    } as unknown as DesktopBridge
    useDesktop.setState({ bridge, updateDismissed: "available 0.2.0" })
    const first = checkForUpdates()
    const second = checkForUpdates()
    expect(checks).toBe(1)
    expect(useDesktop.getState().updateCheck).toEqual({ state: "checking" })
    // The second press starts nothing; the first shows the answer.
    expect(await second).toBeNull()
    answer?.({ state: "available", version: "0.2.0" })
    expect(await first).toEqual({ state: "available", version: "0.2.0" })
    expect(useDesktop.getState().updateCheck).toEqual(
      answered({ state: "available", version: "0.2.0" }),
    )
    // An update found brings the title bar's button back, even one put off before.
    expect(useDesktop.getState().updateDismissed).toBeNull()
  })
})
