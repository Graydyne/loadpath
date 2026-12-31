import { type ChildProcess, spawn } from "node:child_process"
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { type RpcMethod, type RpcResult, decodeRpcResult } from "@loadpath/contracts"
import { APP_COMMAND_ENV, APP_RESOURCES_ENV } from "@loadpath/packaging/cli-launcher"
import { tempDir } from "@loadpath/temp/testing"
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { Result, Schema } from "effect"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

/*
 * `loadpath serve` with its per-launch token, and `loadpath mcp` bridged to it by reading the
 * token file: the path an agent takes to drive the app the user watches.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const PART = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")

const WEB = "http://127.0.0.1:5173"

/** A home of its own, so the test never reads or writes the user's ~/.loadpath. */
const isolatedEnv = (home: string): NodeJS.ProcessEnv => ({
  ...process.env,
  HOME: home,
  LOADPATH_HOME: join(home, ".loadpath"),
  XDG_CONFIG_HOME: join(home, ".config"),
  APPDATA: join(home, "AppData"),
  LOADPATH_TOKEN: "",
})

interface Served {
  readonly proc: ChildProcess
  readonly port: number
  readonly tokenFile: string
  /** The link --web prints: the browser app's own server and token. */
  readonly link: URL
}

/** Start `loadpath serve` on a free port, in `home`, and wait until it listens. */
const startServe = async (home: string): Promise<Served> => {
  const proc = spawn(
    process.execPath,
    [BIN, "serve", "--port", "0", "--workdir", home, "--web", WEB],
    {
      env: isolatedEnv(home),
      stdio: ["ignore", "ignore", "pipe"],
    },
  )
  let stderr = ""
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderr += String(chunk)
  })
  const listening = /ws:\/\/127\.0\.0\.1:(\d+)\//
  await vi.waitFor(() => expect(stderr).toMatch(listening), { timeout: 30_000, interval: 50 })
  const port = Number(listening.exec(stderr)?.[1])
  const link = URL.parse(/Open the web app: (\S+)/.exec(stderr)?.[1] ?? "")
  if (link === null) throw new Error(`serve printed no link: ${stderr}`)
  return { proc, port, tokenFile: join(home, ".loadpath", `agent-token-${port}`), link }
}

const stopServe = async ({ proc }: Served): Promise<void> => {
  const exited = new Promise((done) => proc.once("exit", done))
  proc.kill("SIGTERM")
  await exited
}

const readToken = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ port: Schema.Finite, token: Schema.String })),
)
const tokenIn = (file: string): string => readToken(readFileSync(file, "utf8")).token

/** A JSON-RPC frame from the server: a reply carries the id it answers. */
const readFrame = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({ id: Schema.optional(Schema.Finite), result: Schema.optional(Schema.Unknown) }),
  ),
)

/** The environment as a child process takes it: only the variables that are set. */
const setVariables = (env: NodeJS.ProcessEnv): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]])),
  )

let home: string
let served: Served
let port: number
let tokenFile: string

beforeAll(async () => {
  home = tempDir("loadpath-bridge-")
  served = await startServe(home)
  ;({ port, tokenFile } = served)
}, 60_000)

afterAll(() => stopServe(served))

const mcp = async (args: readonly string[], env: NodeJS.ProcessEnv) => {
  const client = new Client({ name: "bridge-test", version: "1.0.0" })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [BIN, "mcp", ...args],
      env: setVariables(env),
      cwd: home,
      stderr: "ignore",
    }),
  )
  const call = async (name: string, toolArgs: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: toolArgs }, { timeout: 120_000 })
    return {
      text: r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n"),
      isError: r.isError === true,
    }
  }
  return { call, close: () => client.close() }
}

/** The browser app's side: the server and token its link names. */
const browser = () =>
  app(
    served.link.searchParams.get("token") ?? "",
    Number(new URL(served.link.searchParams.get("server") ?? "").port),
  )

/** A client of the socket: the web app sends the token in the query. */
const app = (token: string, at = port) =>
  new Promise<{
    call: <M extends RpcMethod>(method: M, params?: unknown) => Promise<RpcResult<M>>
    close: () => void
  }>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${at}/?token=${token}`)
    const pending = new Map<number, (r: unknown) => void>()
    let next = 1
    socket.addEventListener("message", (e) => {
      const m = readFrame(String(e.data))
      if (m.id !== undefined) pending.get(m.id)?.(m.result)
    })
    socket.addEventListener("error", () => reject(new Error("refused")))
    socket.addEventListener("open", () =>
      resolve({
        close: () => socket.close(),
        call: <M extends RpcMethod>(method: M, params?: unknown) =>
          new Promise<unknown>((done) => {
            const id = next++
            pending.set(id, done)
            socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
          }).then((result) => Result.getOrThrow(decodeRpcResult(method, result))),
      }),
    )
  })

const health = (headers: Record<string, string>) =>
  fetch(`http://127.0.0.1:${port}/health`, { headers }).then((r) => r.status)

describe("loadpath serve", () => {
  it("writes its token with its port to a file only the user can read", () => {
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600)
    const entry = readToken(readFileSync(tokenFile, "utf8"))
    expect(entry.port).toBe(port)
    expect(entry.token).toMatch(/^[0-9a-f]{64}$/)
  })

  it("gives the browser app a server and token of its own, in the link and in no file", async () => {
    const token = served.link.searchParams.get("token") ?? ""
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(served.link.searchParams.get("server")).not.toContain(`:${port}/`)
    // Neither token opens the other's door.
    await expect(app(token)).rejects.toThrow("refused")
    const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter((f) =>
      f.isFile(),
    )
    expect(files.length).toBeGreaterThan(0)
    for (const f of files)
      expect(readFileSync(join(f.parentPath, f.name), "utf8"), f.name).not.toContain(token)
    const user = await browser()
    const paused = (value: boolean) =>
      user.call("execute", {
        command: { cmd: "agents.pause", paused: value },
        author: { kind: "human", name: "You" },
      })
    expect(await paused(true)).toMatchObject({ ok: true })
    expect(await paused(false)).toMatchObject({ ok: true })
    user.close()
  })

  it("makes no person's token from an installed Loadpath", async () => {
    const elsewhere = tempDir("loadpath-bridge-none-")
    const proc = spawn(process.execPath, [BIN, "serve", "--port", "0", "--web", WEB], {
      cwd: elsewhere,
      env: {
        ...isolatedEnv(elsewhere),
        [APP_RESOURCES_ENV]: elsewhere,
        [APP_COMMAND_ENV]: "loadpath",
      },
      stdio: ["ignore", "ignore", "pipe"],
    })
    let stderr = ""
    proc.stderr?.on("data", (chunk: Buffer) => (stderr += String(chunk)))
    const code = await new Promise((done) => proc.once("close", done))
    expect(code).toBe(2)
    expect(stderr).toContain("--web is for working on Loadpath from its source.")
    expect(stderr).not.toContain("token=")
  }, 60_000)

  it("refuses a connection without the token, or with a wrong one", async () => {
    expect(await health({})).toBe(401)
    expect(await health({ Authorization: "Bearer nope" })).toBe(401)
    await expect(app("nope")).rejects.toThrow("refused")
  })
})

describe("loadpath mcp, bridged with the token file", () => {
  it("drives the served session and ends every reply with the user's selection", async () => {
    const agent = await mcp(["--connect", `127.0.0.1:${port}`], isolatedEnv(home))
    try {
      const imported = await agent.call("geometry_import", { path: PART })
      expect(imported.isError).toBe(false)
      expect(imported.text.split("\n").at(-1)).toBe("Selected in the app: nothing.")

      const user = await browser()
      const snap = await user.call("snapshot")
      const hole =
        snap.geometry.status === "loaded"
          ? snap.geometry.features.find((f) => f.name === "hole1")
          : undefined
      await user.call("select", { faces: hole?.faces, item: null })
      const look = await agent.call("study_check")
      expect(look.text.split("\n").at(-1)).toBe("Selected in the app: hole1.")
      const json = await agent.call("study_check", { format: "json" })
      expect(JSON.parse(json.text)).toMatchObject({
        selection: { features: ["hole1"], faces: [], item: null },
      })
      user.close()
    } finally {
      await agent.close()
    }
  }, 120_000)

  it("keeps one token file per server: by port, or the newest running one with no address", async () => {
    const second = await startServe(home)
    try {
      expect(tokenIn(second.tokenFile)).not.toBe(tokenIn(tokenFile))
      const byPort = await mcp(["--connect", `127.0.0.1:${port}`], isolatedEnv(home))
      try {
        expect((await byPort.call("study_snapshot")).isError).toBe(false)
      } finally {
        await byPort.close()
      }
      const newest = await mcp(["--connect"], isolatedEnv(home))
      try {
        expect((await newest.call("geometry_import", { path: PART })).isError).toBe(false)
      } finally {
        await newest.close()
      }
      const user = await app(tokenIn(second.tokenFile), second.port)
      const snap = await user.call("snapshot")
      user.close()
      expect(snap.geometry.status).toBe("loaded")
    } finally {
      await stopServe(second)
    }
    expect(existsSync(second.tokenFile)).toBe(false)
    expect(existsSync(tokenFile)).toBe(true)
  }, 120_000)

  it("says a Loadpath listens but its token is nowhere, and how to fix that", async () => {
    const elsewhere = tempDir("loadpath-bridge-none-")
    const agent = await mcp(["--connect", `127.0.0.1:${port}`], isolatedEnv(elsewhere))
    try {
      const reply = await agent.call("study_snapshot")
      expect(reply.isError).toBe(true)
      expect(reply.text).toContain("AgentTokenMissing")
      expect(reply.text).toContain(`listening on 127.0.0.1:${port} as a Loadpath agent server`)
      expect(reply.text).toContain("Reconnect Agents")
    } finally {
      await agent.close()
    }
  }, 60_000)

  it("headless, replies carry no selection", async () => {
    const agent = await mcp(["--headless"], isolatedEnv(home))
    try {
      const reply = await agent.call("study_snapshot")
      expect(reply.isError).toBe(false)
      expect(reply.text).not.toContain("Selected in the app")
    } finally {
      await agent.close()
    }
  }, 60_000)
})
