import { AgentTokenMissing } from "@loadpath/contracts"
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
    expect(await backend.connect()).toBe(missing)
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
})
