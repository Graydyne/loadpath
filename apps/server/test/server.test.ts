import { request } from "node:http"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { WebSocket } from "ws"
import { LOADPATH_VERSION, type RunningServer, startServer } from "../src/index.ts"
import { workspaceOf } from "@loadpath/session-core"
import { whenDone } from "@loadpath/temp/testing"
import { messageText } from "../src/ws-text.ts"
import { example, maya, newSession, tempDir, testSession, rpcResult } from "./helpers.ts"
import { PERSON_ONLY_METHODS, RPC_ERROR, RPC_PROTOCOL, isRecord } from "@loadpath/contracts"

const TOKEN = "s3cret"
let server: RunningServer

beforeAll(async () => {
  server = await startServer({
    session: newSession(),
    port: 0,
    token: TOKEN,
    connector: null,
    actsAs: "person",
  })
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
      const message: unknown = JSON.parse(messageText(data))
      if (!isRecord(message)) return
      const id = message["id"]
      if (message["method"] === "event") events.push(message["params"])
      else if (typeof id === "number") pending.get(id)?.(message)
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
  it("says its version, protocol and matching connector in hello", async () => {
    const launcher = "/Applications/Loadpath.app/Contents/Resources/cli/loadpath"
    const local = await startServer({
      session: newSession(),
      port: 0,
      token: TOKEN,
      connector: launcher,
      actsAs: "person",
    })
    try {
      const rpc = await connect(local.url, auth)
      expect(await rpc.call("hello")).toMatchObject({
        result: {
          version: LOADPATH_VERSION,
          protocol: RPC_PROTOCOL,
          connector: launcher,
        },
      })
      rpc.close()
    } finally {
      await local.close()
    }
  })

  it("executes a command, pushes its events, and serves the snapshot's blobs", async () => {
    const rpc = await connect(`${server.url}?token=${TOKEN}`, { Origin: "http://localhost:5173" })
    expect(await rpc.call("subscribe")).toMatchObject({ result: { subscribed: true } })
    const reply = rpcResult(
      "execute",
      await rpc.call("execute", {
        command: { cmd: "geometry.import", path: example("cantilever") },
        author: maya,
      }),
    )
    if (!reply.ok) throw new Error(reply.error.message)
    expect(reply.events.map((e) => e.type)).toEqual([
      "command.applied",
      "geometry.changed",
      "job.ended",
    ])
    const [applied] = reply.events
    expect(applied?.type === "command.applied" && applied.entry.cmd).toEqual({
      cmd: "geometry.import",
      path: example("cantilever"),
    })
    expect(rpc.events).toEqual(reply.events)

    const snap = rpcResult("snapshot", await rpc.call("snapshot"))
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

    const bad = await rpc.call("execute", { command: { cmd: "nope" }, author: maya })
    // Every error reply carries its retry disposition.
    expect(bad).toHaveProperty("result")
    expect(isRecord(bad) && bad["result"]).toMatchObject({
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
    // `loadpath serve` is not the desktop app: it has no update to report.
    expect(JSON.parse(String(okHealth.body))).toEqual({ ok: true })
    await expect(
      connect(`${server.url}?token=${TOKEN}`, { Origin: "https://evil.example" }),
    ).rejects.toThrow("403")
    await expect(connect(server.url)).rejects.toThrow("401")
    await expect(connect(`${server.url}?token=wrong`)).rejects.toThrow("401")
    await expect(connect(server.url, { Authorization: "Bearer wrong" })).rejects.toThrow("401")
    expect((await get("/health", { Authorization: "Bearer s3cre" })).status).toBe(401)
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
    await expect(
      startServer({
        session: newSession(),
        port: 0,
        host: "0.0.0.0",
        token: TOKEN,
        connector: null,
        actsAs: "person",
      }),
    ).rejects.toThrow(/loopback/)
  })
})

describe("process mode: connections", () => {
  it("counts open connections and lists the agents on them until they close", async () => {
    const counts: number[] = []
    const session = newSession()
    const local = await startServer({
      session,
      port: 0,
      token: TOKEN,
      connector: null,
      actsAs: "agent",
      onClientsChanged: (n) => counts.push(n),
    })
    try {
      const rpc = await connect(local.url, auth)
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

  it("closing with a goodbye tells each client why (1012, service restart)", async () => {
    const local = await startServer({
      session: newSession(),
      port: 0,
      token: TOKEN,
      connector: null,
      actsAs: "person",
    })
    const socket = new WebSocket(local.url, { headers: auth })
    await new Promise((resolve) => socket.once("open", resolve))
    const closed = new Promise<[number, string]>((resolve) =>
      socket.once("close", (code, reason) => resolve([code, String(reason)])),
    )
    await local.close("Reconnect, please.")
    expect(await closed).toEqual([1012, "Reconnect, please."])
  })
})

describe("process mode: the RPC table", () => {
  it("refuses params that do not match the method's schema", async () => {
    const rpc = await connect(server.url, auth)
    expect(await rpc.call("select", { faces: "f1" })).toMatchObject({
      error: { code: -32602, message: expect.stringContaining("select") },
    })
    expect(await rpc.call("snapshot", { extra: 1 })).toMatchObject({ error: { code: -32602 } })
    rpc.close()
  })

  it("keeps the app's selection, in target words, until its connection closes", async () => {
    const session = newSession()
    const local = await startServer({
      session,
      port: 0,
      token: TOKEN,
      connector: null,
      actsAs: "person",
    })
    try {
      const app = await connect(local.url, auth)
      await app.call("execute", {
        command: { cmd: "geometry.import", path: example("l-bracket") },
        author: maya,
      })
      await app.call("execute", {
        command: { cmd: "support.add", kind: "fixed", target: "hole1" },
        author: maya,
      })
      const snap = session.snapshot()
      if (snap.geometry.status !== "loaded") throw new Error("no geometry")
      const feature = (name: string) => {
        const found = snap.geometry.status === "loaded" ? snap.geometry.features : []
        const f = found.find((x) => x.name === name)
        if (f === undefined) throw new Error(`no ${name}`)
        return f
      }
      const [hole, top] = [feature("hole1"), feature("face.top")]
      const reply = await app.call("select", {
        faces: [...hole.faces, ...top.faces],
        item: "support-1",
      })
      const expected = {
        features: ["hole1", "face.top"],
        faces: [],
        item: { id: "support-1", label: "Fixed-1" },
      }
      expect(reply).toMatchObject({ result: expected })
      // Part of a feature is named by its face ids.
      if (hole.faces.length > 1) {
        expect(await app.call("select", { faces: [hole.faces[0]], item: null })).toMatchObject({
          result: { features: [], faces: [hole.faces[0]], item: null },
        })
        await app.call("select", { faces: [...hole.faces, ...top.faces], item: "support-1" })
      }
      const agent = await connect(local.url, auth)
      expect(await agent.call("selection")).toMatchObject({ result: expected })
      app.close()
      await vi.waitFor(() =>
        expect(session.selection()).toEqual({ features: [], faces: [], item: null }),
      )
      agent.close()
    } finally {
      await local.close()
    }
  })
})

/** A connection to a server of its own, for a person or for agents. */
const over = async (actsAs: "person" | "agent") => {
  const local = await startServer({
    session: newSession(),
    port: 0,
    token: TOKEN,
    connector: null,
    actsAs,
  })
  whenDone(() => local.close())
  const rpc = await connect(local.url, auth)
  return { local, rpc }
}

describe("who a connection acts as", () => {
  const you = { kind: "human", name: "You" }
  const claude = { kind: "agent", name: "Claude" }
  const check = { cmd: "study.check" }

  it("is an agent or a script on the agent port, and never a person", async () => {
    const { rpc } = await over("agent")
    const as = (author: unknown) => rpc.call("execute", { command: check, author })
    expect(await as(claude)).toMatchObject({ result: { ok: true } })
    expect(await as({ kind: "script", name: "Maya" })).toMatchObject({ result: { ok: true } })
    // "You" is what the app calls the person at the window.
    for (const author of [you, maya, { kind: "agent", name: "You" }, {}, null])
      expect(await as(author), JSON.stringify(author)).toMatchObject({
        result: { ok: false, error: { code: "InvalidAuthor" } },
      })
  })

  it("is a person on the window's own server", async () => {
    const { rpc } = await over("person")
    const as = (author: unknown) => rpc.call("execute", { command: check, author })
    expect(await as(you)).toMatchObject({ result: { ok: true } })
    expect(await as(claude)).toMatchObject({ result: { error: { code: "InvalidAuthor" } } })
  })

  it("leaves the window's own methods to the window", async () => {
    const { rpc } = await over("agent")
    const params: Readonly<Record<string, unknown>> = {
      select: { faces: [], item: null },
      viewer: { cameraTouched: true },
    }
    for (const method of PERSON_ONLY_METHODS)
      expect(await rpc.call(method, params[method]), method).toMatchObject({
        error: { code: RPC_ERROR.personOnly },
      })
  })

  it("never lets a browser store a URL that holds the token", async () => {
    const { local, rpc } = await over("person")
    await rpc.call("execute", {
      command: { cmd: "geometry.import", path: example("cantilever") },
      author: maya,
    })
    const { geometry } = rpcResult("snapshot", await rpc.call("snapshot"))
    const id = geometry.status === "loaded" ? geometry.tessellation?.positions : undefined
    const blob = await fetch(`http://127.0.0.1:${local.port}/blob/${id}?token=${TOKEN}`)
    expect(blob.status).toBe(200)
    expect(blob.headers.get("cache-control")).toBe("no-store")
  })
})

describe("process mode: recovery copies for the restore prompt", () => {
  it("offers, restores and discards an earlier launch's unsaved changes", async () => {
    const workDir = tempDir()
    const recoveryDir = tempDir()
    const launch = () => testSession({ workDir, recoveryDir, recoveryDebounceMs: 10 })
    const earlier = launch()
    await earlier.execute({ cmd: "mesh.set", size: "fine" }, maya)
    await earlier.recovery.flush()

    const local = await startServer({
      session: launch(),
      port: 0,
      token: TOKEN,
      connector: null,
      actsAs: "person",
    })
    try {
      const app = await connect(local.url, auth)
      const offer = rpcResult("recovery", await app.call("recovery"))
      expect(offer?.file).toBeNull()
      expect(await app.call("recoveryRestore")).toMatchObject({ result: { ok: true } })
      expect(await app.call("snapshot")).toMatchObject({ result: { mesh: { size: "fine" } } })
      expect(await app.call("recovery")).toMatchObject({ result: null })

      const another = launch()
      await another.execute({ cmd: "mesh.set", size: "coarse" }, maya)
      await another.recovery.flush()
      expect(await app.call("recoveryDiscard")).toMatchObject({ result: { discarded: true } })
      expect(await app.call("recovery")).toMatchObject({ result: null })
      app.close()
    } finally {
      await local.close()
    }
  })
})

describe("process mode: a request that fails", () => {
  it("answers 500 when reading a picture throws, instead of leaving the request hanging", async () => {
    const workspace = workspaceOf(newSession())
    const failing = await startServer({
      workspace: { ...workspace, picture: () => Promise.reject(new Error("disk gone")) },
      port: 0,
      token: TOKEN,
      connector: null,
      actsAs: "person",
    })
    try {
      const reply = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = request(
          { host: "127.0.0.1", port: failing.port, path: "/thumb/ab-cd-dark.png", headers: auth },
          (res) => {
            const chunks: Buffer[] = []
            res.on("data", (c: Buffer) => chunks.push(c))
            res.on("end", () =>
              resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
            )
          },
        )
        req.setTimeout(2000, () => req.destroy(new Error("no answer within 2 s")))
        req.on("error", reject)
        req.end()
      })
      expect(reply.status).toBe(500)
      expect(JSON.parse(reply.body)).toEqual({ error: "Internal error: disk gone" })
    } finally {
      await failing.close()
    }
  })
})
