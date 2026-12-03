import { describe, expect, it, vi } from "vitest"
import { parseDesktopBridge } from "../src/client/desktop-bridge"

// The preload (apps/desktop/src/preload.ts) and this contract ship together; a missing method
// means a mismatched build, which must fall back to the browser path instead of crashing later.
const fn = () => undefined
const complete = {
  version: 1,
  platform: "darwin",
  server: { url: "ws://127.0.0.1:5123/", token: "t" },
  openStepDialog: fn,
  pathForFile: fn,
  setTheme: fn,
  setBusy: fn,
  runFinished: fn,
  fullScreen: { get: fn, onChange: fn },
  agentAccess: { get: fn, set: fn, setPaused: fn, onChange: fn },
}

describe("parseDesktopBridge", () => {
  it("accepts the preload's full contract", () => {
    expect(parseDesktopBridge(complete)).not.toBeNull()
  })

  it.each(["setTheme", "setBusy", "runFinished"])("rejects a bridge without %s", (key) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(parseDesktopBridge({ ...complete, [key]: undefined })).toBeNull()
  })

  it("rejects a bridge that cannot report full screen (the title bar's traffic-light gap)", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(parseDesktopBridge({ ...complete, fullScreen: { get: fn } })).toBeNull()
  })
})
