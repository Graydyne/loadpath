import { AgentTokenMissing, NO_SELECTION, type OwnTab, RPC_PROTOCOL } from "@loadpath/contracts"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import { LOADPATH_VERSION, createWorkspace, startServer } from "@loadpath/server"
import { Result, Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { WebSocketServer } from "ws"
import { wsBackend } from "../src/index.ts"

/*
 * The bridge to the app, at its boundary: what an agent hears when there is no token, and when
 * the app restarts its agent server (Reconnect Agents) under a call.
 */

const servers: WebSocketServer[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => {
      for (const c of s.clients) c.terminate()
      return new Promise((resolve) => s.close(resolve))
    }),
  )
})

const readRequest = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ id: Schema.Finite, method: Schema.String })),
)

const listen = async (wss: WebSocketServer): Promise<string> => {
  servers.push(wss)
  await new Promise((resolve) => wss.once("listening", resolve))
  const address = wss.address()
  if (address === null || typeof address === "string") throw new Error("not on a TCP port")
  return `ws://127.0.0.1:${address.port}/`
}

const SAME_APP = { version: LOADPATH_VERSION, protocol: RPC_PROTOCOL, connector: null }

/**
 * An app built from other code: it answers `hello` as given ("no hello": an app older than the
 * handshake, which does not know the method), a snapshot in a shape this connector cannot read,
 * and every other method as if it worked. Records each method it was sent.
 */
const otherApp = async (hello: unknown) => {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 })
  const received: string[] = []
  wss.on("connection", (socket) => {
    socket.on("message", (data) => {
      if (!Buffer.isBuffer(data)) throw new Error("expected one text frame")
      const { id, method } = readRequest(data.toString("utf8"))
      received.push(method)
      const answer = (body: object) => socket.send(JSON.stringify({ jsonrpc: "2.0", id, ...body }))
      if (method === "hello")
        answer(
          hello === "no hello"
            ? { error: { code: -32601, message: 'Unknown method "hello".' } }
            : { result: hello },
        )
      else if (method === "snapshot") answer({ result: { study: "a shape from another version" } })
      else if (method === "selection") answer({ result: { features: [], ...NO_SELECTION } })
      else if (method === "subscribe") answer({ result: { subscribed: true } })
      else answer({ result: { ok: true, value: null, events: [] } })
    })
  })
  return { url: await listen(wss), received }
}

const bridgeTo = (url: string) =>
  wsBackend({
    url,
    token: () => Promise.resolve(Result.succeed({ token: "t", source: "a test" })),
  })

/** An app stand-in: the first connection's first call is cut off with 1012; later ones answer. */
const restartingApp = async () => {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 })
  servers.push(wss)
  await new Promise((resolve) => wss.once("listening", resolve))
  let connections = 0
  wss.on("connection", (socket) => {
    connections += 1
    const first = connections === 1
    socket.on("message", (data) => {
      // The client sends text frames, which ws hands over as one Buffer.
      if (!Buffer.isBuffer(data)) throw new Error("expected one text frame")
      const request = readRequest(data.toString("utf8"))
      if (request.method === "subscribe") return
      if (request.method === "hello") {
        socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: SAME_APP }))
        return
      }
      if (first)
        socket.close(1012, "Loadpath restarted its agent server. Call the tool again to reconnect.")
      else socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { ok: true } }))
    })
  })
  const address = wss.address()
  if (address === null || typeof address === "string") throw new Error("not on a TCP port")
  return {
    url: `ws://127.0.0.1:${address.port}/`,
    connections: () => connections,
  }
}

describe("the bridge to the app", () => {
  it("answers with the token lookup's own error, naming what listens and the fix", async () => {
    const missing = new AgentTokenMissing({
      message: "Loadpath (PID 4242) is listening on 127.0.0.1:7878 but left no token.",
      fix: "In Loadpath, choose Reconnect Agents.",
    })
    const backend = wsBackend({
      url: "ws://127.0.0.1:7878/",
      token: () => Promise.resolve(Result.fail(missing)),
    })
    expect(await backend.connect()).toEqual(Result.fail(missing))
    const reply = await backend.snapshot()
    expect(Result.isFailure(reply) && reply.failure).toBe(missing)
  })

  it("passes on why the app closed a call, and connects again on the next one", async () => {
    const { url, connections } = await restartingApp()
    const backend = wsBackend({
      url,
      token: () => Promise.resolve(Result.succeed({ token: "t", source: "a test" })),
    })
    const cut = await backend.selection()
    expect(Result.isFailure(cut) && cut.failure).toMatchObject({
      _tag: "AppDisconnected",
      message: expect.stringContaining(
        "(Loadpath restarted its agent server. Call the tool again to reconnect.)",
      ),
    })
    await backend.selection()
    expect(connections()).toBe(2)
    await backend.close()
  })

  it("refuses an app that speaks another protocol before sending it anything, naming both versions and the fix", async () => {
    const launcher = "/Applications/Loadpath.app/Contents/Resources/cli/loadpath"
    const app = await otherApp({
      version: "0.0.1",
      protocol: RPC_PROTOCOL - 1,
      connector: launcher,
    })
    const backend = bridgeTo(app.url)
    const refused = {
      _tag: "AppVersionMismatch",
      message: `The Loadpath app is 0.0.1 (protocol ${RPC_PROTOCOL - 1}) and this connector is ${LOADPATH_VERSION} (protocol ${RPC_PROTOCOL}).`,
      fix: expect.stringContaining(`${launcher} mcp`),
    }
    const connected = await backend.connect()
    expect(Result.isFailure(connected) && connected.failure).toMatchObject(refused)
    // A method whose shape changed, one whose shape did not, and a command: none reaches the app.
    const replies = [
      await backend.snapshot(),
      await backend.selection(),
      await backend.send({ cmd: "history.undo" }, { kind: "agent", name: "test" }),
    ]
    for (const reply of replies)
      expect(Result.isFailure(reply) && reply.failure).toMatchObject(refused)
    expect(new Set(app.received)).toEqual(new Set(["hello"]))
    await backend.close()
  })

  it("refuses an app older than the version handshake the same way", async () => {
    const app = await otherApp("no hello")
    const backend = bridgeTo(app.url)
    const reply = await backend.selection()
    expect(Result.isFailure(reply) && reply.failure).toMatchObject({
      _tag: "AppVersionMismatch",
      message: expect.stringContaining(
        `older than this connector (${LOADPATH_VERSION}, protocol ${RPC_PROTOCOL})`,
      ),
      fix: expect.stringContaining("Contents/Resources/cli/loadpath"),
    })
    expect(new Set(app.received)).toEqual(new Set(["hello"]))
    await backend.close()
  })

  it("works with an app of another version that speaks the same protocol", async () => {
    const patch = { ...SAME_APP, version: "0.0.1" }
    const app = await otherApp(patch)
    const backend = bridgeTo(app.url)
    expect(await backend.connect()).toEqual(Result.succeed(patch))
    expect(Result.isSuccess(await backend.selection())).toBe(true)
    await backend.close()
  })
})

/** A real app's tabs and server; `cut` drops every connection, as an app quitting does. */
const realApp = async (ask: OwnTab) => {
  const workspace = createWorkspace({ workDir: tempDir("loadpath-own-tab-") })
  whenDone(workspace.close)
  const serve = (port: number) =>
    startServer({ workspace, port, token: "t", connector: null, actsAs: "agent" })
  let server = await serve(0)
  whenDone(() => server.close())
  const backend = bridgeTo(server.url)
  whenDone(backend.close)
  expect(Result.isSuccess(await backend.ownTab(ask))).toBe(true)
  return {
    workspace,
    backend,
    restart: async () => {
      await server.close()
      server = await serve(server.port)
    },
  }
}
const named = (n: string) => ({ cmd: "study.set", name: n }) as const

describe("a tab of the connection's own", () => {
  const agent = { kind: "agent", name: "Claude" } as const
  const script = { file: "/work/a.json", writes: [], sweepLimit: 25 }

  it("a script's commands fail after a lost connection, and never reach the shown tab", async () => {
    const { workspace, backend, restart } = await realApp({ author: agent, script, show: false })
    expect(Result.isSuccess(await backend.send(named("Mine"), agent))).toBe(true)
    await restart()
    // The first may meet the closing socket, the next would connect again.
    for (let i = 0; i < 2; i++) {
      const reply = await backend.send(named("Lost"), agent)
      expect(Result.isFailure(reply) && reply.failure._tag).toBe("AppDisconnected")
    }
    expect(workspace.shown().snapshot().name).toBeNull()
  }, 30_000)

  it("an agent connects again to a new tab, never the shown one", async () => {
    const { workspace, backend, restart } = await realApp({
      author: agent,
      script: null,
      show: false,
    })
    await restart()
    await backend.send(named("Again"), agent)
    await backend.send(named("Again"), agent)
    expect(workspace.shown().snapshot().name).toBeNull()
    expect(workspace.sessions().map((s) => s.snapshot().name)).toContain("Again")
  }, 30_000)
})
