import { DESKTOP_IPC } from "@loadpath/contracts/desktop"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { parseDesktopBridge } from "../../web/src/client/desktop-bridge.ts"
import { ipcMainSide } from "../src/ipc.ts"

// The preload and the web app's bridge contract ship together. Load the real preload against a
// stand-in electron and parse what it exposes with the web app's own parser, so a method added on
// one side and forgotten on the other fails here instead of silently dropping the desktop bridge.
const exposed: Record<string, unknown> = {}
/** Every channel the preload's functions use. */
const used = new Set<string>()

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: unknown) => {
      exposed[key] = api
    },
  },
  ipcRenderer: {
    sendSync: (channel: string) => {
      used.add(channel)
      return { platform: "darwin", server: { url: "ws://127.0.0.1:5123/", token: "t" } }
    },
    invoke: (channel: string) => {
      used.add(channel)
      return Promise.resolve(null)
    },
    send: (channel: string) => used.add(channel),
    on: (channel: string) => used.add(channel),
    off: () => undefined,
  },
  webUtils: { getPathForFile: () => "" },
}))

/** Call every function in the exposed bridge, depth first. */
const callAll = (value: unknown) => {
  if (typeof value === "function") value(() => undefined)
  else if (typeof value === "object" && value !== null) Object.values(value).forEach(callAll)
}

describe("preload", () => {
  beforeEach(() => vi.resetModules())

  it("exposes everything the web app's bridge contract asks for", async () => {
    await import("../src/preload.ts")
    expect(parseDesktopBridge(exposed["loadpathDesktop"])).not.toBeNull()
  })

  it("exposes every IPC table entry", async () => {
    await import("../src/preload.ts")
    callAll(exposed["loadpathDesktop"])
    expect([...used].toSorted()).toEqual(
      Object.values(DESKTOP_IPC)
        .map((entry) => entry.channel)
        .toSorted(),
    )
  })
})

/** A stand-in ipcMain that lets the test fire a channel as the renderer would. */
const fakeIpcMain = () => {
  const invokes = new Map<string, (event: unknown, raw: unknown) => unknown>()
  const listeners = new Map<string, (event: { returnValue?: unknown }, raw: unknown) => void>()
  return {
    ipcMain: {
      handle: (channel: string, fn: (event: unknown, raw: unknown) => unknown) => {
        invokes.set(channel, fn)
      },
      on: (channel: string, fn: (event: { returnValue?: unknown }, raw: unknown) => void) => {
        listeners.set(channel, fn)
      },
    },
    invoke: (channel: string, raw: unknown) => invokes.get(channel)?.({}, raw),
    sendSync: (channel: string, raw?: unknown) => {
      const event: { returnValue?: unknown } = {}
      listeners.get(channel)?.(event, raw)
      return event.returnValue
    },
    send: (channel: string, raw: unknown) => listeners.get(channel)?.({}, raw),
  }
}
// The fakes stand in for Electron's ipcMain and events; only the channel wiring is exercised.
const serve = (fromRenderer: boolean) => {
  const fake = fakeIpcMain()
  const side = ipcMainSide(fake.ipcMain as never, () => fromRenderer)
  return { ...fake, handle: side.handle }
}

describe("main IPC", () => {
  const status = { enabled: true, port: 7878, listening: true, clients: 0, error: null }

  it("answers null to a wrongly typed argument without calling the handler", async () => {
    const ipc = serve(true)
    const setAccess = vi.fn(() => status)
    const setTheme = vi.fn()
    ipc.handle("agentAccessSet", setAccess)
    ipc.handle("setTheme", setTheme)

    expect(await ipc.invoke(DESKTOP_IPC.agentAccessSet.channel, "yes")).toBeNull()
    ipc.send(DESKTOP_IPC.setTheme.channel, 1)
    expect(setAccess).not.toHaveBeenCalled()
    expect(setTheme).not.toHaveBeenCalled()

    expect(await ipc.invoke(DESKTOP_IPC.agentAccessSet.channel, true)).toEqual(status)
    ipc.send(DESKTOP_IPC.setTheme.channel, "dark")
    expect(setAccess).toHaveBeenCalledWith(true, {})
    expect(setTheme).toHaveBeenCalledWith("dark", {})
  })

  it("answers null to a sender outside the renderer", async () => {
    const ipc = serve(false)
    const bootstrap = vi.fn(() => ({
      platform: "linux" as const,
      server: { url: "ws://127.0.0.1:1/", token: "t" },
    }))
    ipc.handle("bootstrap", bootstrap)
    ipc.handle("agentAccessGet", () => status)
    expect(ipc.sendSync(DESKTOP_IPC.bootstrap.channel)).toBeNull()
    expect(await ipc.invoke(DESKTOP_IPC.agentAccessGet.channel, undefined)).toBeNull()
    expect(bootstrap).not.toHaveBeenCalled()
  })
})
