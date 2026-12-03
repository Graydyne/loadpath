import type { Author, CommandJson, SessionEvent } from "@loadpath/contracts"
import { Schema } from "effect"
import { BlobMetaSchema, decodeBlob, type BlobArrays, type BlobDType } from "../protocol/blobs"
import {
  decodeCommandResult,
  decodeSnapshot,
  parseFrame,
  protocolViolation,
  type ClientError,
  type ExecResult,
} from "../protocol/rpc"
import { abortError, createBlobCache } from "./blob-cache"
import type { ConnectionStatus, SessionClient, SnapshotResult } from "./session-client"

/**
 * WebSocket JSON-RPC 2.0 client for `loadpath serve` and the desktop app's in-process server
 * (127.0.0.1 only). Methods: execute {command, author}, snapshot, subscribe. Events arrive as
 * `{method: "event", params}` notifications. Blobs: GET /blob/:id and /blob/:id/meta on the same
 * host and port. A bearer token, when the server wants one, goes in `?token=` for the socket
 * (browsers cannot set WebSocket headers) and for blob requests (no CORS preflight).
 */

export interface WsClientOptions {
  /** ws://127.0.0.1:7878/ by default. */
  readonly url?: string
  readonly token?: string
  /** Reject `connect()` if the first socket is not open within this many ms. */
  readonly connectTimeoutMs?: number
  /** Backoff: first retry delay and cap, ms. */
  readonly retryBaseMs?: number
  readonly retryMaxMs?: number
  /** Failed attempts in a row before the status says `offline` (retries continue, slowly). */
  readonly attemptsBeforeOffline?: number
  /** Injected for tests. */
  readonly WebSocket?: typeof WebSocket
  readonly fetch?: typeof fetch
}

const DEFAULT_URL = "ws://127.0.0.1:7878/"

/** The delay before reconnect attempt `n` (1-based): exponential with ±20% jitter, capped. */
export function backoffDelay(n: number, baseMs: number, maxMs: number, random = Math.random) {
  const raw = Math.min(maxMs, baseMs * 2 ** Math.max(0, n - 1))
  return Math.round(raw * (0.8 + 0.4 * random()))
}

const disconnected = (url: string): ClientError => ({
  code: "Disconnected",
  retry: "safe",
  message: `Not connected to the Loadpath server at ${url}.`,
  fix: "Wait for the connection to come back (the title bar shows its state), then try again.",
})

interface Pending {
  readonly resolve: (v: unknown) => void
  readonly reject: (e: ClientError) => void
}

export class WsSessionClient implements SessionClient {
  readonly kind = "ws" as const
  readonly url: string
  readonly httpBase: string
  private socket: WebSocket | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly listeners = new Set<(e: SessionEvent) => void>()
  private readonly statusListeners = new Set<(s: ConnectionStatus) => void>()
  private status: ConnectionStatus
  private attempt = 0
  private closed = false
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private readonly WS: typeof WebSocket
  private readonly fetchFn: typeof fetch
  private readonly blobs = createBlobCache((id, dtype, signal) => this.download(id, dtype, signal))

  constructor(private readonly options: WsClientOptions = {}) {
    this.url = options.url ?? DEFAULT_URL
    const u = new URL(this.url)
    this.httpBase = `${u.protocol === "wss:" ? "https:" : "http:"}//${u.host}`
    this.status = { state: "connecting", url: this.url }
    this.WS = options.WebSocket ?? WebSocket
    this.fetchFn = options.fetch ?? ((...a) => fetch(...a))
  }

  /** Open the first socket. Resolves once open; rejects on timeout or error (first attempt only). */
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`No Loadpath server at ${this.url}.`))
        // Detach first so its close event cannot race a reconnect() the caller makes next.
        const stale = this.socket
        this.socket = null
        stale?.close()
      }, this.options.connectTimeoutMs ?? 1500)
      this.open(
        () => {
          clearTimeout(timeout)
          resolve()
        },
        (e) => {
          clearTimeout(timeout)
          reject(e)
        },
      )
    })
  }

  private socketUrl(): string {
    if (this.options.token === undefined) return this.url
    const u = new URL(this.url)
    u.searchParams.set("token", this.options.token)
    return u.toString()
  }

  private open(onOpen?: () => void, onFirstError?: (e: Error) => void) {
    if (this.closed) return
    if (this.attempt === 0) this.setStatus({ state: "connecting", url: this.url })
    const ws = new this.WS(this.socketUrl())
    this.socket = ws
    let opened = false
    ws.addEventListener("open", () => {
      opened = true
      this.attempt = 0
      // Re-subscribe on every new socket: the server forgets subscriptions with the old one.
      void this.call("subscribe").catch(() => undefined)
      this.setStatus({ state: "connected", url: this.url })
      onOpen?.()
    })
    ws.addEventListener("error", () => {
      if (!opened) onFirstError?.(new Error(`Could not reach ${this.url}.`))
    })
    ws.addEventListener("close", () => {
      if (this.socket === ws) this.socket = null
      for (const p of this.pending.values()) p.reject(disconnected(this.url))
      this.pending.clear()
      // The first connect() reports its own failure; only established sessions reconnect.
      if (this.closed || (!opened && onFirstError !== undefined && this.attempt === 0)) return
      this.scheduleReconnect()
    })
    ws.addEventListener("message", (msg: MessageEvent) => {
      if (typeof msg.data === "string") this.receive(msg.data)
    })
  }

  private scheduleReconnect() {
    this.attempt += 1
    const base = this.options.retryBaseMs ?? 400
    const max = this.options.retryMaxMs ?? 10_000
    const delay = backoffDelay(this.attempt, base, max)
    const offlineAfter = this.options.attemptsBeforeOffline ?? 6
    this.setStatus(
      this.attempt > offlineAfter
        ? {
            state: "offline",
            url: this.url,
            reason: "The Loadpath server is not answering. Retrying in the background.",
          }
        : {
            state: "reconnecting",
            url: this.url,
            attempt: this.attempt,
            retryAt: Date.now() + delay,
          },
    )
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => this.open(), delay)
  }

  reconnect() {
    if (this.closed || this.socket !== null) return
    clearTimeout(this.retryTimer)
    this.attempt = 0
    this.open()
  }

  private receive(text: string) {
    const frame = parseFrame(text)
    switch (frame.kind) {
      case "event":
        for (const l of this.listeners) l(frame.event)
        return
      case "invalid":
        console.error(`Loadpath server: ${frame.reason}`)
        return
      case "error":
      case "response": {
        if (frame.id === null) {
          if (frame.kind === "error") console.error(`Loadpath server: ${frame.message}`)
          return
        }
        const p = this.pending.get(frame.id)
        if (!p) return
        this.pending.delete(frame.id)
        if (frame.kind === "error") p.reject(protocolViolation("reply", frame.message))
        else p.resolve(frame.result)
      }
    }
  }

  private call(method: string, params?: unknown): Promise<unknown> {
    const ws = this.socket
    if (!ws || ws.readyState !== this.WS.OPEN) return Promise.reject(disconnected(this.url))
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      ws.send(
        JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }),
      )
    })
  }

  async execute(command: CommandJson, author: Author): Promise<ExecResult> {
    try {
      return decodeCommandResult(await this.call("execute", { command, author }))
    } catch (e) {
      return { ok: false, error: e as ClientError }
    }
  }

  async snapshot(): Promise<SnapshotResult> {
    try {
      return decodeSnapshot(await this.call("snapshot"))
    } catch (e) {
      return { ok: false, error: e as ClientError }
    }
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  fetchBlob<D extends BlobDType>(id: string, dtype: D, signal?: AbortSignal) {
    return this.blobs.get(id, dtype, signal)
  }

  private async download<D extends BlobDType>(
    id: string,
    dtype: D,
    signal: AbortSignal,
  ): Promise<BlobArrays[D]> {
    // The token goes in the query, not a header: a header would force a CORS preflight, and
    // preflights carry no credentials.
    const query =
      this.options.token === undefined ? "" : `?token=${encodeURIComponent(this.options.token)}`
    const path = `${this.httpBase}/blob/${encodeURIComponent(id)}`
    const [metaRes, dataRes] = await Promise.all([
      this.fetchFn(`${path}/meta${query}`, { signal }),
      this.fetchFn(`${path}${query}`, { signal }),
    ])
    if (signal.aborted) throw abortError()
    if (!metaRes.ok || !dataRes.ok) {
      throw new Error(
        `Blob ${id} could not be loaded (HTTP ${metaRes.ok ? dataRes.status : metaRes.status}). The study may have changed; it reloads with the next snapshot.`,
      )
    }
    const meta = Schema.decodeUnknownSync(BlobMetaSchema)(await metaRes.json())
    return decodeBlob(meta, await dataRes.arrayBuffer(), dtype)
  }

  onStatus(listener: (status: ConnectionStatus) => void): () => void {
    this.statusListeners.add(listener)
    listener(this.status)
    return () => this.statusListeners.delete(listener)
  }

  private setStatus(s: ConnectionStatus) {
    this.status = s
    for (const l of this.statusListeners) l(s)
  }

  close() {
    this.closed = true
    clearTimeout(this.retryTimer)
    this.socket?.close()
  }
}
