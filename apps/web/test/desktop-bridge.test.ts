import { describe, expect, it, vi } from "vitest"
import { parseDesktopBridge } from "../src/client/desktop-bridge"

// The preload (apps/desktop/src/preload.ts) and this contract ship together; a missing method
// means a mismatched build, which must fall back to the browser path instead of crashing later.
const fn = () => undefined
const complete = {
  version: 1,
  bootstrap: {
    platform: "darwin",
    server: { url: "ws://127.0.0.1:5123/", token: "t" },
    agentServer: { state: "listening", port: 7878, problem: null },
  },
  openStepDialog: fn,
  pathForFile: fn,
  setTheme: fn,
  fullScreen: { get: fn, onChange: fn },
  agents: { onChange: fn, reconnect: fn, clients: fn, connect: fn, disconnect: fn },
  updates: {
    get: fn,
    onChange: fn,
    restart: fn,
    dismiss: fn,
    download: fn,
    skip: fn,
    check: fn,
    onCheckRequested: fn,
    checkHere: fn,
  },
}

describe("parseDesktopBridge", () => {
  it("accepts the preload's full contract", () => {
    expect(parseDesktopBridge(complete)).not.toBeNull()
  })

  it.each(["setTheme"])("rejects a bridge without %s", (key) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(parseDesktopBridge({ ...complete, [key]: undefined })).toBeNull()
  })

  it("carries why agents cannot connect when the agent server failed to listen", () => {
    const agentServer = {
      state: "failed",
      port: 7878,
      error: "Port 7878 is in use by another app.",
    }
    const bridge = parseDesktopBridge({
      ...complete,
      bootstrap: { ...complete.bootstrap, agentServer },
    })
    expect(bridge?.agentServer).toEqual(agentServer)
  })

  it("rejects a bridge without the agent server's status (a mismatched build)", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { agentServer: _, ...bootstrap } = complete.bootstrap
    expect(parseDesktopBridge({ ...complete, bootstrap })).toBeNull()
  })

  it("rejects a bridge without every update call (a build from before updates)", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(parseDesktopBridge({ ...complete, updates: undefined })).toBeNull()
    expect(parseDesktopBridge({ ...complete, updates: { get: fn, onChange: fn } })).toBeNull()
  })

  it("rejects a bridge without Reconnect Agents or the agent server's changes", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(parseDesktopBridge({ ...complete, agents: { onChange: fn } })).toBeNull()
    expect(parseDesktopBridge({ ...complete, agents: { reconnect: fn } })).toBeNull()
  })

  it("rejects a bridge without Connect and Disconnect (a build from before them)", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(
      parseDesktopBridge({ ...complete, agents: { onChange: fn, reconnect: fn, clients: fn } }),
    ).toBeNull()
  })

  it("passes on Connect's answer only when it decodes", async () => {
    const answer = { clients: [], ok: true, said: "Start a new Codex session to connect." }
    const sent: unknown[] = []
    const bridge = parseDesktopBridge({
      ...complete,
      agents: {
        ...complete.agents,
        connect: (client: unknown) => {
          sent.push(client)
          return Promise.resolve(sent.length === 1 ? answer : { ok: "yes" })
        },
      },
    })
    expect(await bridge?.agents.connect("codex")).toEqual(answer)
    expect(sent).toEqual(["codex"])
    expect(await bridge?.agents.connect("codex")).toBeNull()
  })

  it("passes on agent server changes that decode, and the status Reconnect Agents returns", async () => {
    let push: (value: unknown) => void = fn
    const status = { state: "listening", port: 7878, problem: "Could not write the file." }
    const bridge = parseDesktopBridge({
      ...complete,
      agents: {
        ...complete.agents,
        onChange: (listen: (value: unknown) => void) => {
          push = listen
          return fn
        },
        reconnect: () => Promise.resolve({ ...status, problem: null }),
      },
    })
    const seen: unknown[] = []
    bridge?.agents.onChange((s) => seen.push(s))
    push(status)
    push({ state: "listening" })
    expect(seen).toEqual([status])
    expect(await bridge?.agents.reconnect()).toEqual({ ...status, problem: null })
  })

  it("rejects a bridge that cannot report full screen (the title bar's traffic-light gap)", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(parseDesktopBridge({ ...complete, fullScreen: { get: fn } })).toBeNull()
  })
})
