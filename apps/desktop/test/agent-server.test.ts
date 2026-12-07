import { existsSync, readFileSync, statSync } from "node:fs"
import { mkdtemp } from "node:fs/promises"
import { type Server, createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  type AgentAccessController,
  createAgentAccess,
  followPaused,
  pauseAgents,
} from "../src/agent-access.ts"
import { startCore } from "../src/server.ts"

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

/** Agent access over a real core, wired as the desktop main process wires it. */
const setup = async () => {
  const workDir = await mkdtemp(join(tmpdir(), "loadpath-agent-"))
  const tokenDir = await mkdtemp(join(tmpdir(), "loadpath-userdata-"))
  const core = await startCore({
    workDir,
    tools: {},
    allowedOrigins: [],
    tokenDir,
    recoveryDir: join(tokenDir, "recovery"),
    // These tests export no reports; the app passes Electron's printer.
    printPdf: () => Promise.reject(new Error("No PDF printing in this test.")),
    paper: "A4",
  })
  const port = await freePort()
  const agents = createAgentAccess({
    port,
    startServer: core.startAgentServer,
    onChange: () => undefined,
  })
  controller = agents
  closeCore = core.close
  return { agents, port, session: core.session, tokenFile: join(tokenDir, `agent-token-${port}`) }
}

/** The token `loadpath mcp` reads from the app's token file. */
const tokenIn = (file: string): string =>
  (JSON.parse(readFileSync(file, "utf8")) as { token: string }).token

/** A WebSocket JSON-RPC client, as `loadpath mcp --connect` opens one. */
const connectAgent = async (port: number, token: string) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`)
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve())
    socket.addEventListener("error", () => reject(new Error("WebSocket failed")))
  })
  let id = 0
  const call = (method: string, params?: unknown) =>
    new Promise<unknown>((resolve) => {
      id += 1
      const mine = id
      const onMessage = (event: MessageEvent) => {
        const reply: unknown = JSON.parse(String(event.data))
        if (typeof reply === "object" && reply !== null && "id" in reply && reply.id === mine) {
          socket.removeEventListener("message", onMessage)
          resolve(reply)
        }
      }
      socket.addEventListener("message", onMessage)
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: mine, method, params }))
    })
  const execute = (command: unknown) =>
    call("execute", { command, author: { kind: "agent", name: "Claude" } })
  return { socket, call, execute }
}

let controller: AgentAccessController | null = null
let closeCore: (() => Promise<void>) | null = null
afterEach(async () => {
  await controller?.close()
  await closeCore?.()
  controller = null
  closeCore = null
})

describe("agent access", () => {
  it("is off until enabled", async () => {
    const { agents, port } = await setup()
    expect(agents.status()).toEqual({
      enabled: false,
      port,
      listening: false,
      clients: 0,
      error: null,
    })
  })

  it("serves the session on the agent port and counts sockets as they open and close", async () => {
    const { agents, port, tokenFile } = await setup()
    expect(await agents.setEnabled(true)).toEqual({
      enabled: true,
      port,
      listening: true,
      clients: 0,
      error: null,
    })
    // The per-launch token, with the port, in a file only the user can read.
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(tokenFile, "utf8"))).toMatchObject({ port })
    await expect(connectAgent(port, "wrong")).rejects.toThrow()

    const agent = await connectAgent(port, tokenIn(tokenFile))
    await until(() => agents.status().clients === 1)
    expect(await agent.call("snapshot")).toMatchObject({ id: 1, result: expect.any(Object) })

    agent.socket.close()
    await until(() => agents.status().clients === 0)

    const token = tokenIn(tokenFile)
    expect(await agents.setEnabled(false)).toMatchObject({ enabled: false, listening: false })
    expect(existsSync(tokenFile)).toBe(false)
    await expect(connectAgent(port, token)).rejects.toThrow()
  })

  it("reports a taken port as a plain error and recovers once it is free", async () => {
    const { agents, port } = await setup()
    const blocker = await occupy(port)
    expect(await agents.setEnabled(true)).toEqual({
      enabled: true,
      port,
      listening: false,
      clients: 0,
      error: `Port ${port} is in use by another app.`,
    })

    await new Promise<void>((resolve) => blocker.close(() => resolve()))
    expect(await agents.setEnabled(true)).toMatchObject({ listening: true, error: null })
  })

  it("pausing from the menu refuses the agent's next command with AgentsPaused", async () => {
    const { agents, port, session, tokenFile } = await setup()
    const paused: boolean[] = []
    followPaused(session, (p) => paused.push(p))
    await agents.setEnabled(true)
    const agent = await connectAgent(port, tokenIn(tokenFile))
    expect(await agent.execute({ cmd: "study.check" })).toMatchObject({ result: { ok: true } })

    expect(await pauseAgents(session, true, "maya")).toMatchObject({ ok: true })
    expect(await agent.execute({ cmd: "study.check" })).toMatchObject({
      result: { ok: false, error: { code: "AgentsPaused" } },
    })
    expect(session.snapshot().agents.paused).toBe(true)

    await pauseAgents(session, false, "maya")
    expect(await agent.execute({ cmd: "study.check" })).toMatchObject({ result: { ok: true } })
    expect(paused).toEqual([false, true, false])
    agent.socket.close()
  })
})
