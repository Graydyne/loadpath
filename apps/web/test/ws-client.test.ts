import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectionStatus } from "../src/client/session-client"
import { backoffDelay, WsSessionClient } from "../src/client/ws-client"
import { blobOf } from "../src/protocol/blobs"

/** A WebSocket stand-in the test drives: open, close, and the server's replies. */
class FakeSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static all: FakeSocket[] = []
  readonly OPEN = 1
  readyState = 0
  readonly sent: { id: number; method: string; params?: unknown }[] = []
  constructor(readonly url: string) {
    super()
    FakeSocket.all.push(this)
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as FakeSocket["sent"][number])
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.dispatchEvent(new Event("close"))
  }
  open() {
    this.readyState = 1
    this.dispatchEvent(new Event("open"))
  }
  fail() {
    this.dispatchEvent(new Event("error"))
    this.close()
  }
  reply(id: number, result: unknown) {
    const data = JSON.stringify({ jsonrpc: "2.0", id, result })
    this.dispatchEvent(new MessageEvent("message", { data }))
  }
  push(params: unknown) {
    const data = JSON.stringify({ jsonrpc: "2.0", method: "event", params })
    this.dispatchEvent(new MessageEvent("message", { data }))
  }
}

const last = () => {
  const s = FakeSocket.all.at(-1)
  if (!s) throw new Error("no socket")
  return s
}

function client(extra: { fetch?: typeof fetch } = {}) {
  return new WsSessionClient({
    url: "ws://127.0.0.1:4000/",
    token: "s3cret",
    retryBaseMs: 100,
    retryMaxMs: 1000,
    attemptsBeforeOffline: 2,
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    ...extra,
  })
}

beforeEach(() => {
  FakeSocket.all = []
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe("backoffDelay", () => {
  it("doubles from the base, caps, and jitters by ±20%", () => {
    expect(backoffDelay(1, 400, 10_000, () => 0.5)).toBe(400)
    expect(backoffDelay(3, 400, 10_000, () => 0.5)).toBe(1600)
    expect(backoffDelay(20, 400, 10_000, () => 0.5)).toBe(10_000)
    expect(backoffDelay(1, 400, 10_000, () => 0)).toBe(320)
    expect(backoffDelay(1, 400, 10_000, () => 1)).toBe(480)
  })
})

describe("WsSessionClient", () => {
  it("sends the token in the socket URL, subscribes and says it shows a viewport on open", async () => {
    const c = client()
    const connected = c.connect()
    expect(new URL(last().url).searchParams.get("token")).toBe("s3cret")
    last().open()
    await connected
    expect(last().sent.map((m) => [m.method, m.params])).toEqual([
      ["subscribe", undefined],
      ["viewer", { cameraTouched: false }],
    ])
  })

  it("sends the user's selection, and again on a new socket", async () => {
    const c = client()
    const connected = c.connect()
    last().open()
    await connected
    const selection = { faces: ["f3" as never], item: "load-1" as never }
    c.select(selection)
    expect(last().sent.at(-1)).toMatchObject({ method: "select", params: selection })
    last().close()
    await vi.advanceTimersByTimeAsync(200)
    last().open()
    expect(last().sent.map((m) => [m.method, m.params])).toEqual([
      ["subscribe", undefined],
      ["select", selection],
      ["viewer", { cameraTouched: false }],
    ])
    c.close()
  })

  it("reconnects with backoff, re-subscribes, and reports each state", async () => {
    const c = client()
    const states: ConnectionStatus["state"][] = []
    c.onStatus((s) => states.push(s.state))
    const connected = c.connect()
    last().open()
    await connected
    last().close()
    expect(states.at(-1)).toBe("reconnecting")
    await vi.advanceTimersByTimeAsync(200)
    expect(FakeSocket.all).toHaveLength(2)
    last().fail()
    await vi.advanceTimersByTimeAsync(400)
    last().fail()
    // Past attemptsBeforeOffline the status says offline; retries continue.
    expect(states.at(-1)).toBe("offline")
    await vi.advanceTimersByTimeAsync(1500)
    last().open()
    expect(states.at(-1)).toBe("connected")
    expect(last().sent.map((m) => [m.method, m.params])).toEqual([
      ["subscribe", undefined],
      ["viewer", { cameraTouched: false }],
    ])
    c.close()
  })

  it("fails pending calls with Disconnected when the socket drops", async () => {
    const c = client()
    const connected = c.connect()
    last().open()
    await connected
    const pending = c.execute({ cmd: "history.undo" }, { kind: "human", name: "You" })
    last().close()
    const res = await pending
    expect(!res.ok && res.error.code).toBe("Disconnected")
    c.close()
  })

  it("decodes replies and turns a malformed one into a ProtocolViolation", async () => {
    const c = client()
    const connected = c.connect()
    last().open()
    await connected
    const good = c.execute({ cmd: "history.undo" }, { kind: "human", name: "You" })
    last().reply(last().sent.at(-1)?.id ?? 0, { ok: true, value: null, events: [] })
    expect((await good).ok).toBe(true)
    const snap = c.snapshot()
    last().reply(last().sent.at(-1)?.id ?? 0, { version: "one" })
    const r = await snap
    expect(!r.ok && r.error.code).toBe("ProtocolViolation")
    c.close()
  })

  it("delivers decoded events to subscribers", async () => {
    const c = client()
    const seen: string[] = []
    c.subscribe((e) => seen.push(e.type))
    const connected = c.connect()
    last().open()
    await connected
    last().push({ type: "study.changed", reason: "open" })
    expect(seen).toEqual(["study.changed"])
    c.close()
  })

  it("fetches typed blobs with the token in the query (no CORS preflight)", async () => {
    const { meta, bytes } = blobOf("tess-1", Float32Array.of(1, 2, 3), 3)
    const urls: string[] = []
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      urls.push(url)
      expect(init?.headers).toBeUndefined()
      return url.includes("/meta")
        ? new Response(JSON.stringify(meta))
        : new Response(bytes.slice(0))
    }) as typeof fetch
    const c = client({ fetch: fake })
    const arr = await c.fetchBlob("tess-1", "float32")
    expect(arr).toEqual(Float32Array.of(1, 2, 3))
    expect(urls.toSorted()).toEqual([
      "http://127.0.0.1:4000/blob/tess-1/meta?token=s3cret",
      "http://127.0.0.1:4000/blob/tess-1?token=s3cret",
    ])
    // Immutable: the second request is served from the cache.
    await c.fetchBlob("tess-1", "float32")
    expect(urls).toHaveLength(2)
  })
})
