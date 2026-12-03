import { mkdtemp } from "node:fs/promises"
import { type Server, createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSession, startServer } from "@loadpath/server"
import { afterEach, describe, expect, it } from "vitest"
import {
  type AgentAccess,
  type AgentAccessController,
  createAgentAccess,
} from "../src/agent-access.ts"

const freePort = async (): Promise<number> => {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  if (address === null || typeof address === "string") throw new Error("no port")
  return address.port
}

const occupy = async (port: number): Promise<Server> => {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  return server
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10))
  expect(check()).toBe(true)
}

/** An agent access controller over a real token-less core server. */
const setup = async () => {
  const workDir = await mkdtemp(join(tmpdir(), "loadpath-agent-"))
  const session = createSession({ workDir })
  const port = await freePort()
  const changes: AgentAccess[] = []
  const agents = createAgentAccess({
    port,
    startBackend: () => startServer({ session, port: 0, host: "127.0.0.1" }),
    onChange: (status) => changes.push(status),
  })
  return { agents, port, changes }
}

/** Open a WebSocket; resolves once the handshake is done. */
const openSocket = (port: number) =>
  new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/`)
    socket.addEventListener("open", () => resolve(socket))
    socket.addEventListener("error", () => reject(new Error("WebSocket failed")))
  })

/** Open a WebSocket and call the JSON-RPC `snapshot` method, as `loadpath mcp --connect` does. */
const snapshotOver = async (port: number) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`)
  const reply = await new Promise<unknown>((resolve, reject) => {
    socket.addEventListener("open", () =>
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "snapshot" })),
    )
    socket.addEventListener("message", (event) => resolve(JSON.parse(String(event.data))))
    socket.addEventListener("error", () => reject(new Error("WebSocket failed")))
  })
  return { socket, reply }
}

let controller: AgentAccessController | null = null
afterEach(async () => {
  await controller?.close()
  controller = null
})

describe("agent access", () => {
  it("is off until enabled", async () => {
    const { agents, port } = await setup()
    controller = agents
    expect(agents.status()).toEqual({
      enabled: false,
      port,
      listening: false,
      clients: 0,
      paused: false,
      error: null,
    })
  })

  it("serves the session on the agent port and counts connected agents", async () => {
    const { agents, port } = await setup()
    controller = agents
    expect(await agents.setEnabled(true)).toEqual({
      enabled: true,
      port,
      listening: true,
      clients: 0,
      paused: false,
      error: null,
    })

    const { socket, reply } = await snapshotOver(port)
    expect(reply).toMatchObject({ jsonrpc: "2.0", id: 1, result: expect.any(Object) })
    expect(agents.status().clients).toBe(1)

    socket.close()
    await until(() => agents.status().clients === 0)

    expect(await agents.setEnabled(false)).toMatchObject({ enabled: false, listening: false })
    await expect(snapshotOver(port)).rejects.toThrow()
  })

  it("reports a taken port as a plain error and recovers once it is free", async () => {
    const { agents, port, changes } = await setup()
    controller = agents
    const blocker = await occupy(port)
    expect(await agents.setEnabled(true)).toEqual({
      enabled: true,
      port,
      listening: false,
      clients: 0,
      paused: false,
      error: `Port ${port} is in use by another app.`,
    })
    expect(changes.at(-1)?.error).toBe(`Port ${port} is in use by another app.`)

    await new Promise<void>((resolve) => blocker.close(() => resolve()))
    expect(await agents.setEnabled(true)).toMatchObject({ listening: true, error: null })
  })

  it("holds agent requests while paused and delivers them on resume", async () => {
    const { agents, port, changes } = await setup()
    controller = agents
    await agents.setEnabled(true)
    expect(agents.setPaused(true)).toMatchObject({ listening: true, paused: true })
    expect(changes.at(-1)?.paused).toBe(true)

    const socket = await openSocket(port)
    const replies: unknown[] = []
    socket.addEventListener("message", (event) => replies.push(JSON.parse(String(event.data))))
    socket.send(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "snapshot" }))
    await new Promise((r) => setTimeout(r, 300))
    expect(replies).toEqual([])

    expect(agents.setPaused(false)).toMatchObject({ paused: false })
    expect(changes.at(-1)?.paused).toBe(false)
    await until(() => replies.length === 1)
    expect(replies[0]).toMatchObject({ jsonrpc: "2.0", id: 7, result: expect.any(Object) })
    socket.close()
  })
})
