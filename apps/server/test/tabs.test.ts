import { request } from "node:http"
import { type TabsView, tabsInOrder } from "@loadpath/contracts"
import { afterEach, describe, expect, it } from "vitest"
import { WebSocket } from "ws"
import { type RunningServer, startServer } from "../src/index.ts"
import { messageText } from "../src/ws-text.ts"
import { example, manualClock, maya, tempDir, testWorkspace } from "./helpers.ts"

/*
 * Study tabs over the server: one workspace of sessions behind one port. Each connection talks to
 * its tab; the app's connection (it reports a viewport) follows the shown tab; blobs of every tab
 * come from the one route; tabs are pushed as `tabs` notifications after subscribe.
 */

const TOKEN = "tabs-token"
let server: RunningServer | null = null
afterEach(async () => {
  await server?.close()
  server = null
})

interface Rpc {
  readonly call: (
    method: string,
    params?: unknown,
  ) => Promise<{ result?: unknown; error?: unknown }>
  readonly pushed: { method: string; params: unknown }[]
  readonly close: () => void
}

const connect = (port: number): Promise<Rpc> =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${TOKEN}`)
    const pending = new Map<number, (r: { result?: unknown; error?: unknown }) => void>()
    const pushed: { method: string; params: unknown }[] = []
    let next = 1
    socket.on("message", (data) => {
      const m = JSON.parse(messageText(data)) as {
        id?: number
        method?: string
        params?: unknown
        result?: unknown
        error?: unknown
      }
      if (m.method !== undefined) pushed.push({ method: m.method, params: m.params })
      else if (m.id !== undefined) pending.get(m.id)?.(m)
    })
    socket.on("open", () =>
      resolve({
        pushed,
        close: () => socket.close(),
        call: (method, params) =>
          new Promise((done) => {
            const id = next++
            pending.set(id, done)
            socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
          }),
      }),
    )
    socket.on("error", reject)
  })

const exec = async (rpc: Rpc, command: unknown, author: unknown = maya) => {
  const reply = (await rpc.call("execute", { command, author })).result as {
    ok: boolean
    value?: unknown
    error?: { code: string; message: string }
  }
  if (!reply.ok)
    throw new Error(`${JSON.stringify(command)}: ${reply.error?.code} ${reply.error?.message}`)
  return reply.value
}

const blobStatus = (port: number, id: string): Promise<number> =>
  new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: `/blob/${id}?token=${TOKEN}` }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
      .on("error", reject)
      .end()
  })

const settle = () => new Promise((r) => setTimeout(r, 50))

describe("study tabs over the server", () => {
  it("open in their own sessions, push the tabs, and move the app's connection to the shown tab", async () => {
    const workspace = testWorkspace({ workDir: tempDir() })
    server = await startServer({ workspace, port: 0, token: TOKEN })
    const app = await connect(server.port)
    await app.call("viewer", { cameraTouched: false })
    await app.call("subscribe")
    await exec(app, { cmd: "geometry.import", path: example("l-bracket") })
    const first = (await app.call("snapshot")).result as { session: string }

    const opened = (await exec(app, { cmd: "tab.open" })) as TabsView
    expect(tabsInOrder(opened).map((t) => t.id)).toEqual(["tab-1", "tab-2"])
    await settle()
    expect(app.pushed.some((p) => p.method === "tabs")).toBe(true)
    // The app now shows the new, empty tab: a snapshot of another session, with no part.
    const second = (await app.call("snapshot")).result as {
      session: string
      geometry: { status: string }
    }
    expect(second.session).not.toBe(first.session)
    expect(second.geometry.status).toBe("none")

    // The first tab's blobs are still served from the one route.
    const tess = workspace.sessions()[0]?.snapshot().geometry
    const positions = tess?.status === "loaded" ? tess.tessellation?.positions : undefined
    expect(positions).toBeDefined()
    expect(await blobStatus(server.port, positions ?? "")).toBe(200)

    const tabs = (await app.call("tabs")).result as TabsView
    expect(tabs.shown.id).toBe("tab-2")
    app.close()
  })

  it("never offer an open tab's recovery copy as one an earlier launch left", async () => {
    const time = manualClock(Date.now())
    const workspace = testWorkspace({
      workDir: tempDir(),
      recoveryDir: tempDir("loadpath-recovery-"),
      recoveryDebounceMs: 10,
      recoveryClock: time.clock,
    })
    await workspace.execute({ cmd: "mesh.set", size: "fine" }, maya)
    await workspace.shown().recovery.flush()
    await workspace.execute({ cmd: "tab.open" }, maya)
    expect(await workspace.shown().recovery.offer()).toBeNull()
  })
})
