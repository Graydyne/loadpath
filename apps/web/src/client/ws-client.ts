import {
  type Author,
  type CommandJson,
  RpcEventSchema,
  type RpcMethod,
  type RpcParams,
  RpcResponseSchema,
  type RpcResult,
  RpcTabsSchema,
  type TabsView,
  type SessionEvent,
  type UserSelection,
  type ViewerReport,
  NO_SELECTION,
  RPC_PROTOCOL,
  decodeRpcResult,
  encodeRpcRequest,
} from "@loadpath/contracts"
import { Option, Result, Schema } from "effect"
import { BlobMetaSchema, decodeBlob, type BlobArrays, type BlobDType } from "../protocol/blobs"
import {
  protocolViolation,
  versionMismatch,
  type ClientError,
  type ExecResult,
} from "../protocol/rpc"
import { decodeSnapshot } from "../protocol/snapshot-decode"
import { abortError, createBlobCache } from "./blob-cache"
import type {
  ClientCapabilities,
  ConnectionStatus,
  ProjectsClient,
  RecoveryClient,
  SelectingClient,
  SnapshotResult,
  TabsClient,
} from "./session-client"

/**
 * WebSocket JSON-RPC 2.0 client for `loadpath serve` and the desktop app's in-process server
 * (127.0.0.1 only), speaking the RPC_METHODS table of @loadpath/contracts: every request is
 * encoded and every result and event decoded with the same schemas the server uses. Blobs: GET /blob/:id and /blob/:id/meta on the same
 * host and port. A bearer token, when the server wants one, goes in `?token=` for the socket
 * (browsers cannot set WebSocket headers) and for blob requests (no CORS preflight), which are
 * never cached: the browser's disk cache would keep the token with the URL.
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

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(RpcEventSchema))
const decodeTabs = Schema.decodeUnknownOption(Schema.fromJsonString(RpcTabsSchema))
const decodeResponse = Schema.decodeUnknownResult(Schema.fromJsonString(RpcResponseSchema))

/** `loadpath serve`: it reads parts from disk by path and has no SolidCraft link yet. */
export const SERVER_CAPABILITIES: ClientCapabilities = {
  fillet: false,
  linkSolidCraft: false,
  openByName: false,
  agentDemo: false,
}

export class WsSessionClient implements SelectingClient {
  readonly capabilities = SERVER_CAPABILITIES
  readonly url: string
  readonly httpBase: string
  private socket: WebSocket | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly listeners = new Set<(e: SessionEvent) => void>()
  private readonly tabListeners = new Set<(tabs: TabsView) => void>()
  private readonly statusListeners = new Set<(s: ConnectionStatus) => void>()
  private status: ConnectionStatus
  private attempt = 0
  private closed = false
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  /** The user's selection as last given; the server forgets it with the old socket. */
  private selection: UserSelection = NO_SELECTION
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
      void this.call("subscribe", undefined).catch(() => undefined)
      if (this.selection !== NO_SELECTION) this.sendSelection()
      // This app shows a viewport: agents' view.focus and view.set reach it.
      this.viewer({ cameraTouched: false })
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
    const event = decodeEvent(text)
    if (Option.isSome(event)) {
      for (const l of this.listeners) l(event.value.params)
      return
    }
    const tabs = decodeTabs(text)
    if (Option.isSome(tabs)) {
      for (const l of this.tabListeners) l(tabs.value.params)
      return
    }
    const frame = decodeResponse(text)
    if (Result.isFailure(frame)) {
      console.error(`Loadpath server: unrecognised message: ${frame.failure.message}`)
      return
    }
    const { id, error, result } = frame.success
    const p = typeof id === "number" ? this.pending.get(id) : undefined
    if (p === undefined || typeof id !== "number") {
      if (error !== undefined) console.error(`Loadpath server: ${error.message}`)
      return
    }
    this.pending.delete(id)
    if (error !== undefined) p.reject(protocolViolation("reply", error.message))
    else p.resolve(result)
  }

  /** One method of the RPC table: params encoded, the result as it came, not yet decoded. */
  private async send<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<unknown> {
    const ws = this.socket
    if (!ws || ws.readyState !== this.WS.OPEN) throw disconnected(this.url)
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      ws.send(JSON.stringify(encodeRpcRequest(id, method, params)))
    })
  }

  /** One method of the RPC table: params encoded, the result decoded with its schema. */
  private async call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>> {
    const decoded = decodeRpcResult(method, await this.send(method, params))
    if (Result.isFailure(decoded)) throw protocolViolation(method, decoded.failure.message)
    return decoded.success
  }

  /**
   * The server's hello, once per socket, before its first snapshot: a server of another protocol
   * (an older build left running) is said as such, before any of its messages are decoded.
   */
  private helloChecked: {
    readonly socket: WebSocket
    readonly ok: Promise<ClientError | null>
  } | null = null

  private checkHello(): Promise<ClientError | null> {
    const socket = this.socket
    if (socket === null) return Promise.resolve(disconnected(this.url))
    if (this.helloChecked?.socket === socket) return this.helloChecked.ok
    const ok = this.call("hello", undefined).then(
      (server) => (server.protocol === RPC_PROTOCOL ? null : versionMismatch(server)),
      (e: unknown) => e as ClientError,
    )
    this.helloChecked = { socket, ok }
    return ok
  }

  readonly recovery: RecoveryClient = {
    offer: () => this.call("recovery", undefined).catch(() => null),
    restore: async () => {
      try {
        return await this.call("recoveryRestore", undefined)
      } catch (e) {
        return { ok: false, error: e as ClientError }
      }
    },
    discard: async () => {
      await this.call("recoveryDiscard", undefined).catch(() => undefined)
    },
  }

  readonly tabs: TabsClient = {
    view: () => this.call("tabs", undefined).catch(() => null),
    subscribe: (listener) => {
      this.tabListeners.add(listener)
      return () => this.tabListeners.delete(listener)
    },
  }

  readonly projects: ProjectsClient = {
    picture: async (file, signal) => {
      // The token in the query, as for blobs: a header would force a CORS preflight.
      const query =
        this.options.token === undefined ? "" : `?token=${encodeURIComponent(this.options.token)}`
      const url = `${this.httpBase}/thumb/${encodeURIComponent(file)}${query}`
      const res = await this.fetchFn(url, {
        cache: "no-store",
        ...(signal === undefined ? {} : { signal }),
      })
      if (!res.ok) throw new Error(`The picture ${file} could not be loaded (HTTP ${res.status}).`)
      return res.blob()
    },
  }

  async execute(command: CommandJson, author: Author): Promise<ExecResult> {
    try {
      return await this.call("execute", { command, author })
    } catch (e) {
      return { ok: false, error: e as ClientError }
    }
  }

  async snapshot(): Promise<SnapshotResult> {
    try {
      const mismatch = await this.checkHello()
      if (mismatch !== null) return { ok: false, error: mismatch }
      return { ok: true, snapshot: decodeSnapshot(await this.send("snapshot", undefined)) }
    } catch (e) {
      return { ok: false, error: e as ClientError }
    }
  }

  select(selection: UserSelection): void {
    this.selection = selection
    this.sendSelection()
  }

  viewer(report: ViewerReport): void {
    // Best effort: a lost report only means an agent may move the camera a moment too soon.
    void this.call("viewer", report).catch(() => undefined)
  }

  private sendSelection() {
    // Best effort: while disconnected it is sent again when the next socket opens.
    void this.call("select", this.selection).catch(() => undefined)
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
      this.fetchFn(`${path}/meta${query}`, { signal, cache: "no-store" }),
      this.fetchFn(`${path}${query}`, { signal, cache: "no-store" }),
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
