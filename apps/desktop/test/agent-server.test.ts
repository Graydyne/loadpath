import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs"
import { createServer as createWebServer } from "node:http"
import { type Server, createServer } from "node:net"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import type { AgentServer } from "@loadpath/contracts/desktop"
import { findAgentToken } from "@loadpath/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { followPaused, pauseAgents } from "../src/agent-pause.ts"
import { type CoreOptions, startCore } from "../src/server.ts"
import { type UpdaterEvent, createUpdates } from "../src/updates/updates.ts"
import { Schema } from "effect"

const freePort = async (): Promise<number> => {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  if (address === null || typeof address === "string") throw new Error("no port")
  return address.port
}

/** Another program on `port`: it takes connections and never answers. */
const occupy = async (port: number): Promise<Server> => {
  const server = createServer((socket) => socket.resume())
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  return server
}

/**
 * A core as the desktop main process starts it at launch, in a fresh userData folder: no
 * preferences file, nothing that could turn the agent server off.
 */
const launch = async (
  port: number,
  prepare?: (userData: string) => void,
  app?: CoreOptions["app"],
  log: CoreOptions["log"] = () => undefined,
) => {
  const workDir = tempDir("loadpath-agent-")
  // Short: the agent socket lives under it, and a socket path must fit in 103 bytes on macOS.
  const userData = tempDir("loadpath-ud-")
  prepare?.(userData)
  const statuses: AgentServer[] = []
  const logged: string[] = []
  const core = await startCore({
    workDir,
    samplesDir: workDir,
    connector: "/Applications/Loadpath.app/Contents/Resources/cli/loadpath",
    tools: {},
    allowedOrigins: [],
    agentPort: port,
    tokenDir: userData,
    recoveryDir: join(userData, "recovery"),
    // These tests export no reports; the app passes Electron's printer.
    printPdf: () => Promise.reject(new Error("No PDF printing in this test.")),
    paper: "A4",
    onAgentServer: (status) => statuses.push(status),
    log: (line) => {
      logged.push(line)
      log(line)
    },
    ...(app === undefined ? {} : { app }),
  })
  closeCore = core.close
  return { core, userData, logged, statuses, tokenFile: join(userData, `agent-token-${port}`) }
}

/** The token `loadpath mcp` reads from the app's token file. */
const tokenIn = (file: string): string =>
  Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
    JSON.parse(readFileSync(file, "utf8")),
  ).token

/** A WebSocket JSON-RPC client, as `loadpath mcp --connect` opens one. */
const connectAgent = async (port: number, token: string) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`)
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.addEventListener("close", (event) =>
      resolve({ code: event.code, reason: event.reason }),
    ),
  )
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
  return { socket, call, execute, closed }
}

let closeCore: (() => Promise<void>) | null = null
afterEach(async () => {
  await closeCore?.()
  closeCore = null
})

describe("agent server", () => {
  it("is listening after launch with no preferences at all, behind the per-launch token", async () => {
    const port = await freePort()
    const { core, userData, tokenFile } = await launch(port)
    expect(readdirSync(userData)).not.toContain("preferences.json")
    expect(core.agentServer()).toEqual({ state: "listening", port, problem: null })

    // The token, with the port, in a file only the user can read.
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(tokenFile, "utf8"))).toMatchObject({ port })
    await expect(connectAgent(port, "wrong")).rejects.toThrow()

    const token = tokenIn(tokenFile)
    const agent = await connectAgent(port, token)
    expect(await agent.call("snapshot")).toMatchObject({ id: 1, result: expect.any(Object) })
    agent.socket.close()

    // Quitting stops it and takes the token file with it.
    await core.close()
    closeCore = null
    expect(existsSync(tokenFile)).toBe(false)
    await expect(connectAgent(port, token)).rejects.toThrow()
  })

  it("keeps the window's token from agents: not in a file, a log line or an answer", async () => {
    const port = await freePort()
    const lines: string[] = []
    const { core, userData, tokenFile } = await launch(port, undefined, undefined, (line) =>
      lines.push(line),
    )
    const agent = await connectAgent(port, tokenIn(tokenFile))
    const answers = await Promise.all(
      ["hello", "snapshot", "tabs", "selection", "recovery"].map((method) => agent.call(method)),
    )
    const refusal = await agent.call("execute", {
      command: { cmd: "agents.pause", paused: true },
      author: { kind: "human", name: "You" },
    })
    expect(refusal).toMatchObject({ result: { ok: false, error: { code: "InvalidAuthor" } } })
    agent.socket.close()
    const files = readdirSync(userData, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => readFileSync(join(f.parentPath, f.name), "utf8"))
    expect(files.length).toBeGreaterThan(0)
    expect(lines.length).toBeGreaterThan(0)
    const seen = JSON.stringify([files, lines, answers, refusal, process.env, process.argv])
    expect(seen).toContain(tokenIn(tokenFile))
    expect(seen).not.toContain(core.token)
    // And an agent's token does not open the window's server.
    await expect(connectAgent(core.server.port, tokenIn(tokenFile))).rejects.toThrow()
  })

  it("leaves the app running and says why when the port is taken", async () => {
    const port = await freePort()
    const blocker = await occupy(port)
    try {
      const { core, tokenFile } = await launch(port)
      expect(core.agentServer()).toEqual({
        state: "failed",
        port,
        error: `Port ${port} is in use by another app. Quit the app that uses it, then restart Loadpath.`,
      })
      expect(existsSync(tokenFile)).toBe(false)
      // The renderer's own server is up regardless.
      expect(core.server.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/$/)
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()))
    }
  })

  it("says another copy of Loadpath is open when that is what holds the port", async () => {
    const port = await freePort()
    const first = await launch(port)
    const second = await launch(port)
    try {
      expect(second.core.agentServer()).toEqual({
        state: "failed",
        port,
        error: "Another copy of Loadpath is open, and agents connect to that one.",
      })
      // The first keeps its agents.
      expect(first.core.agentServer()).toMatchObject({ state: "listening", port })
    } finally {
      await first.core.close()
    }
  })

  it("does not take another program's health answer for a Loadpath", async () => {
    const port = await freePort()
    const other = createWebServer((_request, response) => response.end('{"ok":true}'))
    await new Promise<void>((resolve) => other.listen(port, "127.0.0.1", resolve))
    try {
      const { core } = await launch(port)
      expect(core.agentServer()).toMatchObject({
        state: "failed",
        error: `Port ${port} is in use by another app. Quit the app that uses it, then restart Loadpath.`,
      })
    } finally {
      await new Promise<void>((resolve) => other.close(() => resolve()))
    }
  })

  it("pausing from the menu refuses the agent's next command with AgentsPaused", async () => {
    const port = await freePort()
    const { core, tokenFile } = await launch(port)
    const workspace = core.workspace
    const paused: boolean[] = []
    followPaused(workspace, (p) => paused.push(p))
    const agent = await connectAgent(port, tokenIn(tokenFile))
    expect(await agent.execute({ cmd: "study.check" })).toMatchObject({ result: { ok: true } })

    expect(await pauseAgents(workspace, true)).toMatchObject({ ok: true })
    expect(await agent.execute({ cmd: "study.check" })).toMatchObject({
      result: { ok: false, error: { code: "AgentsPaused" } },
    })
    expect(workspace.shown().snapshot().agents.paused).toBe(true)

    await pauseAgents(workspace, false)
    expect(await agent.execute({ cmd: "study.check" })).toMatchObject({ result: { ok: true } })
    expect(paused).toEqual([false, true, false])
    agent.socket.close()
  })
})

describe("agent server redundancy", () => {
  it("writes its token file again when it goes missing while the app runs", async () => {
    const port = await freePort()
    const { tokenFile } = await launch(port)
    const token = tokenIn(tokenFile)
    // FSEvents misses changes in a watch's first moments; the periodic check would catch it later.
    await new Promise((r) => setTimeout(r, 200))
    rmSync(tokenFile)
    await vi.waitFor(() => expect(existsSync(tokenFile)).toBe(true), { timeout: 5000 })
    expect(tokenIn(tokenFile)).toBe(token)
  })

  it("hands agents the token through the socket when there is no file", async () => {
    const port = await freePort()
    const { core, userData, logged } = await launch(port, (at) => {
      // A folder the app cannot write a file in, but whose socket folder already exists.
      mkdirSync(join(at, "ipc"), { mode: 0o700 })
      chmodSync(at, 0o500)
    })
    try {
      const status = core.agentServer()
      expect(status).toMatchObject({ state: "listening", port })
      // Agents connect as ever, so nobody is alarmed; the log has the detail.
      expect(status).toMatchObject({ problem: null })
      expect(logged.join("\n")).toMatch(/Could not write the agent token file .*EACCES/)
      const found = await findAgentToken([userData], port)
      expect(found?.from).toBe(join(userData, "ipc", `${port}.sock`))
      const agent = await connectAgent(port, found?.entry.token ?? "")
      expect(await agent.call("snapshot")).toMatchObject({ result: expect.any(Object) })
      agent.socket.close()
    } finally {
      chmodSync(userData, 0o700)
    }
  })

  it("Reconnect agents restarts the server on the same port with a new token file", async () => {
    const port = await freePort()
    const { core, tokenFile, statuses } = await launch(port)
    const before = tokenIn(tokenFile)
    const agent = await connectAgent(port, before)

    expect(await core.reconnectAgents()).toEqual({ state: "listening", port, problem: null })
    expect(await agent.closed).toEqual({
      code: 1012,
      reason: "Loadpath restarted its agent server. Call the tool again to reconnect.",
    })
    const after = tokenIn(tokenFile)
    expect(after).not.toBe(before)
    await expect(connectAgent(port, before)).rejects.toThrow()
    const again = await connectAgent(port, after)
    expect(await again.call("snapshot")).toMatchObject({ result: expect.any(Object) })
    again.socket.close()
    expect(statuses.at(-1)).toEqual({ state: "listening", port, problem: null })
  })
})

/** An app whose update is downloaded and ready, with the updater and clock stood in. */
const readyUpdates = () => {
  const listeners: ((event: UpdaterEvent) => void)[] = []
  const installs: string[] = []
  const updates = createUpdates({
    running: "0.1.0",
    source: {
      kind: "on",
      connect: (listener) => {
        listeners.push(listener)
        return {
          check: () => undefined,
          download: () => undefined,
          install: () => installs.push("install"),
        }
      },
    },
    clock: {
      now: () => Date.parse("2026-12-07T10:00:00.000Z"),
      after: (_, fire) => (fire(), () => undefined),
    },
    log: () => undefined,
    onChange: () => undefined,
    holdRestart: () => Promise.resolve(null),
    beforeRestart: () => Promise.resolve(),
    skipped: () => null,
    skip: () => undefined,
  })
  updates.start()
  for (const listener of listeners) {
    listener({ type: "found", version: "0.2.0" })
    updates.download()
    listener({ type: "downloaded", version: "0.2.0" })
  }
  return { updates, installs }
}

describe("the app's update, for agents", () => {
  it("reads it, asks the person to restart (never restarts), and doctor's /health says so", async () => {
    const port = await freePort()
    const { updates, installs } = readyUpdates()
    const { tokenFile } = await launch(port, undefined, updates.host)
    const token = tokenIn(tokenFile)
    const agent = await connectAgent(port, token)
    expect(await agent.execute({ cmd: "app.update" })).toMatchObject({
      result: {
        ok: true,
        value: { running: "0.1.0", update: { state: "ready", version: "0.2.0", asked: null } },
      },
    })
    expect(await agent.execute({ cmd: "app.update", restart: true })).toMatchObject({
      result: { ok: true, value: { update: { state: "ready", asked: { by: "Claude" } } } },
    })
    expect(installs).toEqual([])
    const health = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(await health.json()).toMatchObject({
      ok: true,
      update: { update: { state: "ready", version: "0.2.0" } },
    })
    agent.socket.close()
  })
})
