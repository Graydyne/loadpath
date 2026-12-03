import {
  type LoadpathError,
  LoadpathErrorSchema,
  type SessionEvent,
  SessionEventSchema,
  StudySnapshotSchema,
  isRecord,
  loadpathError,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { WebSocket } from "ws"
import type { Backend } from "./backend.ts"
import type { BackendResult } from "./errors.ts"

/*
 * The bridged backend: JSON-RPC 2.0 over WebSocket to `loadpath serve` (or the desktop app, which
 * starts the same server). It connects lazily and reconnects on the next call after the app
 * restarts, so an MCP client that starts before the app keeps its tools; every call while no app
 * listens answers AppNotRunning with how to start it.
 */

export interface WsBackendOptions {
  /** ws://127.0.0.1:7878/ */
  readonly url: string
  readonly token?: string
  /** How long a connection attempt may take. Default 2000 ms. */
  readonly connectTimeoutMs?: number
}

interface Pending {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: LoadpathError) => void
}

const appNotRunning = (url: string, reason: string): LoadpathError =>
  loadpathError(
    "AppNotRunning",
    `No Loadpath app is answering at ${url} (${reason}).`,
    "Start it (`loadpath serve`, or open the Loadpath desktop app), then call the tool again. Or restart this MCP server with `loadpath mcp --headless` to work without the app.",
  )

const connectionLost = (url: string): LoadpathError =>
  loadpathError(
    "AppDisconnected",
    `The Loadpath app at ${url} closed the connection before answering; the command may or may not have run.`,
    "Call study_snapshot to see the current study before sending a change again.",
  )

/** Everything the app sends is decoded with the contracts schemas: no casts at this boundary. */
const asError = (u: unknown): LoadpathError | null =>
  Result.getOrNull(Schema.decodeUnknownResult(LoadpathErrorSchema)(u))
const asEvent = (u: unknown): SessionEvent | null =>
  Result.getOrNull(Schema.decodeUnknownResult(SessionEventSchema)(u))

const versionMismatch = (what: string): LoadpathError =>
  loadpathError(
    "BridgeError",
    `The Loadpath app answered ${what} with something this MCP server cannot read.`,
    "Make sure the app and this MCP server are the same Loadpath version.",
  )

export const wsUrl = (hostPort: string): string => {
  if (hostPort.startsWith("ws://") || hostPort.startsWith("wss://")) return hostPort
  return `ws://${hostPort.includes(":") ? hostPort : `${hostPort}:7878`}/`
}

/** Open one socket, or fail with AppNotRunning. */
const open = (options: WsBackendOptions): Promise<WebSocket | LoadpathError> =>
  new Promise((resolve) => {
    const socket = new WebSocket(options.url, {
      headers: options.token === undefined ? {} : { Authorization: `Bearer ${options.token}` },
      handshakeTimeout: options.connectTimeoutMs ?? 2000,
    })
    const fail = (reason: string) => {
      socket.removeAllListeners()
      socket.terminate()
      resolve(appNotRunning(options.url, reason))
    }
    socket.once("open", () => {
      socket.removeAllListeners("error")
      resolve(socket)
    })
    socket.once("error", (error) => fail(error.message))
    socket.once("unexpected-response", (_req, res) =>
      fail(
        res.statusCode === 401
          ? "it refused the token: pass the right one with --token or LOADPATH_TOKEN"
          : `HTTP ${res.statusCode ?? "error"}`,
      ),
    )
  })

export interface WsBackend extends Backend {
  /** Connect now; resolves to an error when no app answers. */
  readonly connect: () => Promise<LoadpathError | null>
}

export const wsBackend = (options: WsBackendOptions): WsBackend => {
  const listeners = new Set<(event: SessionEvent) => void>()
  const pending = new Map<number, Pending>()
  let socket: WebSocket | null = null
  let connecting: Promise<WebSocket | LoadpathError> | null = null
  let nextId = 1

  const onMessage = (data: unknown) => {
    let message: unknown
    try {
      message = JSON.parse(String(data))
    } catch {
      return
    }
    for (const m of Array.isArray(message) ? message : [message]) {
      if (!isRecord(m)) continue
      if (m["method"] === "event") {
        const event = asEvent(m["params"])
        if (event !== null) for (const listener of listeners) listener(event)
        continue
      }
      const id = m["id"]
      const waiter = typeof id === "number" ? pending.get(id) : undefined
      if (waiter === undefined || typeof id !== "number") continue
      pending.delete(id)
      const error = m["error"]
      if (isRecord(error)) {
        waiter.reject(
          loadpathError(
            "BridgeError",
            `The Loadpath app rejected the request: ${String(error["message"])}`,
            "This is a bug in the bridge between the MCP server and the app; restart both. If it persists, use `loadpath mcp --headless`.",
          ),
        )
      } else {
        waiter.resolve(m["result"])
      }
    }
  }

  const ensure = async (): Promise<WebSocket | LoadpathError> => {
    if (socket !== null && socket.readyState === WebSocket.OPEN) return socket
    connecting ??= open(options).then((result) => {
      connecting = null
      if (result instanceof WebSocket) {
        socket = result
        result.on("message", onMessage)
        result.on("close", () => {
          socket = null
          for (const waiter of pending.values()) waiter.reject(connectionLost(options.url))
          pending.clear()
        })
        result.on("error", () => result.terminate())
        result.send(JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "subscribe" }))
      }
      return result
    })
    return connecting
  }

  const call = async (method: string, params?: unknown): Promise<unknown> => {
    const ws = await ensure()
    if (!(ws instanceof WebSocket)) return ws
    const id = nextId++
    return new Promise<unknown>((resolve) => {
      pending.set(id, { resolve, reject: resolve })
      ws.send(
        JSON.stringify(
          params === undefined
            ? { jsonrpc: "2.0", id, method }
            : { jsonrpc: "2.0", id, method, params },
        ),
      )
    })
  }

  return {
    mode: "bridged",
    connect: async () => {
      const ws = await ensure()
      return ws instanceof WebSocket ? null : ws
    },
    execute: async (command, author): Promise<BackendResult> => {
      const result = await call("execute", { command, author })
      if (isRecord(result) && result["ok"] === true) return { ok: true, value: result["value"] }
      const error = asError(isRecord(result) && result["ok"] === false ? result["error"] : result)
      return { ok: false, error: error ?? versionMismatch("execute") }
    },
    snapshot: async () => {
      const result = await call("snapshot")
      const decoded = Schema.decodeUnknownResult(StudySnapshotSchema)(result)
      if (Result.isSuccess(decoded)) return { ok: true, value: decoded.success }
      return { ok: false, error: asError(result) ?? versionMismatch("snapshot") }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    describe: () =>
      `bridged to the Loadpath app at ${options.url}: the user watches every change live and may change the study too, so read study_snapshot before assuming the setup is still yours`,
    close: async () => {
      const ws = socket
      socket = null
      if (ws !== null) ws.close()
    },
  }
}
