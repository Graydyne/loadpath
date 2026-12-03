import { request } from "node:http"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { type RunningServer, type StudySnapshot, startServer } from "../src/index.ts"
import { example, maya, newSession } from "./helpers.ts"

const TOKEN = "s3cret"
let server: RunningServer

beforeAll(async () => {
  server = await startServer({ session: newSession(), port: 0, token: TOKEN })
})
afterAll(() => server.close())

interface Rpc {
  readonly call: (method: string, params?: unknown) => Promise<unknown>
  readonly events: unknown[]
  readonly close: () => void
}

const connect = (url: string, headers: Record<string, string> = {}): Promise<Rpc> =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers })
    const pending = new Map<number, (r: unknown) => void>()
    const events: unknown[] = []
    let next = 1
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as { id?: number; method?: string; params?: unknown }
      if (message.method === "event") events.push(message.params)
      else if (message.id !== undefined) pending.get(message.id)?.(message)
    })
    socket.on("open", () =>
      resolve({
        events,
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
    socket.on("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)))
  })

const get = (
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: server.port, path, headers, method }, (res) => {
      const chunks: Buffer[] = []
      res.on("data", (c: Buffer) => chunks.push(c))
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
      )
    })
    req.on("error", reject)
    req.end()
  })

const auth = { Authorization: `Bearer ${TOKEN}` }

describe("process mode: WebSocket JSON-RPC and HTTP blobs", () => {
  it("executes a command, pushes its events, and serves the snapshot's blobs", async () => {
    const rpc = await connect(`${server.url}?token=${TOKEN}`, { Origin: "http://localhost:5173" })
    expect(await rpc.call("subscribe")).toMatchObject({ result: { subscribed: true } })
    const reply = (await rpc.call("execute", {
      command: { cmd: "geometry.import", path: example("cantilever") },
      author: maya,
    })) as { result: { ok: boolean; events: { type: string; entry?: { cmd: { cmd: string } } }[] } }
    expect(reply.result.ok).toBe(true)
    expect(reply.result.events.map((e) => e.type)).toEqual(["command.applied", "geometry.changed"])
    expect(reply.result.events[0]?.entry?.cmd).toEqual({
      cmd: "geometry.import",
      path: example("cantilever"),
    })
    expect(rpc.events).toEqual(reply.result.events)

    const snap = ((await rpc.call("snapshot")) as { result: StudySnapshot }).result
    if (snap.geometry.status !== "loaded" || snap.geometry.tessellation === null)
      throw new Error("no geometry")
    const ref = snap.geometry.tessellation
    const meta = await get(`/blob/${ref.positions}/meta`, auth)
    expect(JSON.parse(String(meta.body))).toMatchObject({
      dtype: "float32",
      itemSize: 3,
      length: ref.vertices * 3,
    })
    const bytes = await get(`/blob/${ref.positions}`, auth)
    expect(bytes.status).toBe(200)
    expect(bytes.headers["content-type"]).toBe("application/octet-stream")
    expect(bytes.body.byteLength).toBe(ref.vertices * 3 * 4)
    const positions = new Float32Array(bytes.body.buffer, bytes.body.byteOffset, ref.vertices * 3)
    expect(Math.max(...positions)).toBeCloseTo(100, 3)

    const bad = (await rpc.call("execute", { command: { cmd: "nope" }, author: maya })) as {
      result: { ok: boolean; error: { code: string } }
    }
    // Every error reply carries its retry disposition.
    expect(bad.result).toMatchObject({
      ok: false,
      error: { code: "UnknownCommand", retry: "never" },
    })
    expect(await rpc.call("frobnicate")).toMatchObject({ error: { code: -32601 } })
    rpc.close()
  })

  it("refuses non-loopback Host and Origin headers and missing tokens", async () => {
    expect((await get("/health", { ...auth, Host: "evil.example:7878" })).status).toBe(403)
    expect((await get("/health", { ...auth, Origin: "https://evil.example" })).status).toBe(403)
    expect((await get("/health")).status).toBe(401)
    const okHealth = await get("/health", { ...auth, Origin: "http://localhost:5173" })
    expect(okHealth.status).toBe(200)
    expect(okHealth.headers["access-control-allow-origin"]).toBe("http://localhost:5173")
    await expect(
      connect(`${server.url}?token=${TOKEN}`, { Origin: "https://evil.example" }),
    ).rejects.toThrow("403")
    await expect(connect(server.url)).rejects.toThrow("401")
    expect((await get("/blob/nope", auth)).status).toBe(404)
  })

  it("answers a CORS preflight from a loopback origin without the token", async () => {
    // Browsers never send Authorization on a preflight, so it must not need the token.
    const preflight = await get(
      "/blob/anything",
      {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
      },
      "OPTIONS",
    )
    expect(preflight.status).toBe(204)
    expect(preflight.headers["access-control-allow-origin"]).toBe("http://localhost:5173")
    expect(String(preflight.headers["access-control-allow-headers"])).toMatch(/Authorization/i)
    expect(String(preflight.headers["access-control-allow-methods"])).toContain("GET")
    const evil = await get(
      "/blob/anything",
      { Origin: "https://evil.example", "Access-Control-Request-Method": "GET" },
      "OPTIONS",
    )
    expect(evil.status).toBe(403)
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined()
  })

  it("refuses to listen on a non-loopback address", async () => {
    await expect(startServer({ session: newSession(), port: 0, host: "0.0.0.0" })).rejects.toThrow(
      /loopback/,
    )
  })
})

describe("process mode: connections", () => {
  it("counts open connections and lists the agents on them until they close", async () => {
    const counts: number[] = []
    const session = newSession()
    const local = await startServer({
      session,
      port: 0,
      onClientsChanged: (n) => counts.push(n),
    })
    try {
      const rpc = await connect(local.url)
      await rpc.call("execute", {
        command: { cmd: "study.check" },
        author: { kind: "agent", name: "Claude" },
      })
      expect(session.snapshot().agents.connected.map((a) => a.name)).toEqual(["Claude"])
      rpc.close()
      await vi.waitFor(() => expect(counts).toEqual([1, 0]))
      expect(session.snapshot().agents.connected).toEqual([])
    } finally {
      await local.close()
    }
  })
})
