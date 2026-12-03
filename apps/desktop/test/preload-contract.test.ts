import { beforeEach, describe, expect, it, vi } from "vitest"
import { parseDesktopBridge } from "../../web/src/client/desktop-bridge.ts"

// The preload and the web app's bridge contract ship together. Load the real preload against a
// stand-in electron and parse what it exposes with the web app's own parser, so a method added on
// one side and forgotten on the other fails here instead of silently dropping the desktop bridge.
const exposed: Record<string, unknown> = {}

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: unknown) => {
      exposed[key] = api
    },
  },
  ipcRenderer: {
    sendSync: () => ({
      platform: "darwin",
      server: { url: "ws://127.0.0.1:5123/", token: "t" },
    }),
    invoke: () => Promise.resolve(null),
    send: () => undefined,
    on: () => undefined,
    off: () => undefined,
  },
  webUtils: { getPathForFile: () => "" },
}))

describe("preload", () => {
  beforeEach(() => vi.resetModules())

  it("exposes everything the web app's bridge contract asks for", async () => {
    await import("../src/preload.ts")
    expect(parseDesktopBridge(exposed["loadpathDesktop"])).not.toBeNull()
  })
})
