import {
  type LoadpathError,
  RpcEventSchema,
  type RpcMethod,
  type RpcParams,
  RpcResponseSchema,
  type RpcResult,
  type SessionEvent,
  decodeRpcResult,
  encodeRpcRequest,
  errorFromReply,
  loadpathError,
} from "@loadpath/contracts"
import { Option, Result, Schema } from "effect"
import { WebSocket } from "ws"
import type { BridgedBackend } from "./backend.ts"

/*
 * The bridged backend: JSON-RPC 2.0 over WebSocket to `loadpath serve` (or the desktop app, which
 * starts the same server), every message encoded and decoded with the RPC_METHODS table. It
 * connects lazily and reconnects on the next call after the app restarts, so an MCP client that
 * starts before the app keeps its tools; every call while no app listens answers AppNotRunning
 * with how to start it.
 */

export interface WsBackendOptions {
  /** ws://127.0.0.1:7878/ */
  readonly url: string
  /**
   * The server's token, looked up at every connection attempt: the app makes a new one each
   * launch, and this MCP server outlives app restarts. Null when none is known.
   */
  readonly token: () => Promise<string | null>
  /** Where the token comes from, for the error when there is none or it is refused. */
  readonly tokenSource: string
  /** How long a connection attempt may take. Default 2000 ms. */
  readonly connectTimeoutMs?: number
}

const appNotRunning = (url: string, reason: string): LoadpathError =>
  loadpathError(
    "AppNotRunning",
    `No Loadpath app is answering at ${url} (${reason}).`,
    "Start it (`loadpath serve`, or open the Loadpath desktop app and turn on Let AI agents connect), then call the tool again. Or restart this MCP server with `loadpath mcp --headless` to work without the app.",
  )

const connectionLost = (url: string): LoadpathError =>
  loadpathError(
    "AppDisconnected",
    `The Loadpath app at ${url} closed the connection before answering; the command may or may not have run.`,
    "Call study_snapshot to see the current study before sending a change again.",
  )

const versionMismatch = (method: string, issue: string): LoadpathError =>
  loadpathError(
    "BridgeError",
    `The Loadpath app answered ${method} with something this MCP server cannot read: ${issue}`,
    "Make sure the app and this MCP server are the same Loadpath version.",
  )

const rejected = (message: string): LoadpathError =>
  loadpathError(
    "BridgeError",
    `The Loadpath app rejected the request: ${message}`,
    "This is a bug in the bridge between the MCP server and the app; restart both. If it persists, use `loadpath mcp --headless`.",
  )

export const wsUrl = (hostPort: string): string => {
  if (hostPort.startsWith("ws://") || hostPort.startsWith("wss://")) return hostPort
  return `ws://${hostPort.includes(":") ? hostPort : `${hostPort}:7878`}/`
}

/** Open one socket, or fail with AppNotRunning. */
const open = async (
  options: WsBackendOptions,
): Promise<Result.Result<WebSocket, LoadpathError>> => {
  const token = await options.token()
  if (token === null) {
    return Result.fail(
      appNotRunning(options.url, `no token for it in ${options.tokenSource}; is the app running?`),
    )
  }
  return new Promise((resolve) => {
    const socket = new WebSocket(options.url, {
      headers: { Authorization: `Bearer ${token}` },
      handshakeTimeout: options.connectTimeoutMs ?? 2000,
    })
    const fail = (reason: string) => {
      socket.removeAllListeners()
      socket.terminate()
      resolve(Result.fail(appNotRunning(options.url, reason)))
    }
    socket.once("open", () => {
      socket.removeAllListeners("error")
      resolve(Result.succeed(socket))
    })
    socket.once("error", (error) => fail(error.message))
    socket.once("unexpected-response", (_req, res) =>
      fail(
        res.statusCode === 401
          ? `it refused the token from ${options.tokenSource}; the app may have restarted since`
          : `HTTP ${res.statusCode ?? "error"}`,
      ),
    )
  })
}

const decodeResponse = Schema.decodeUnknownOption(Schema.fromJsonString(RpcResponseSchema))
const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(RpcEventSchema))

export interface WsBackend extends BridgedBackend {
  /** Connect now; resolves to an error when no app answers. */
  readonly connect: () => Promise<LoadpathError | null>
}

type Pending = (reply: Result.Result<unknown, LoadpathError>) => void

export const wsBackend = (options: WsBackendOptions): WsBackend => {
  const listeners = new Set<(event: SessionEvent) => void>()
  const pending = new Map<number, Pending>()
  let socket: WebSocket | null = null
  let connecting: Promise<Result.Result<WebSocket, LoadpathError>> | null = null
  let nextId = 1

  const onMessage = (data: unknown) => {
    const text = String(data)
    const event = decodeEvent(text)
    if (Option.isSome(event)) {
      for (const listener of listeners) listener(event.value.params)
      return
    }
    const response = decodeResponse(text)
    if (Option.isNone(response) || typeof response.value.id !== "number") return
    const waiter = pending.get(response.value.id)
    if (waiter === undefined) return
    pending.delete(response.value.id)
    const { error, result } = response.value
    waiter(error === undefined ? Result.succeed(result) : Result.fail(rejected(error.message)))
  }

  const ensure = async (): Promise<Result.Result<WebSocket, LoadpathError>> => {
    if (socket !== null && socket.readyState === WebSocket.OPEN) return Result.succeed(socket)
    connecting ??= open(options).then((opened) => {
      connecting = null
      if (Result.isSuccess(opened)) {
        const ws = opened.success
        socket = ws
        ws.on("message", onMessage)
        ws.on("close", () => {
          socket = null
          for (const waiter of pending.values()) waiter(Result.fail(connectionLost(options.url)))
          pending.clear()
        })
        ws.on("error", () => ws.terminate())
        void call("subscribe", undefined)
      }
      return opened
    })
    return connecting
  }

  /** One method call, its params encoded and its result decoded with the RPC table. */
  const call = async <M extends RpcMethod>(
    method: M,
    params: RpcParams<M>,
  ): Promise<Result.Result<RpcResult<M>, LoadpathError>> => {
    const ws = await ensure()
    if (Result.isFailure(ws)) return Result.fail(ws.failure)
    const id = nextId++
    const raw = await new Promise<Result.Result<unknown, LoadpathError>>((resolve) => {
      pending.set(id, resolve)
      ws.success.send(JSON.stringify(encodeRpcRequest(id, method, params)))
    })
    return Result.flatMap(raw, (result) =>
      Result.mapError(decodeRpcResult(method, result), (e) => versionMismatch(method, e.message)),
    )
  }

  return {
    mode: "bridged",
    connect: async () => {
      const ws = await ensure()
      return Result.isFailure(ws) ? ws.failure : null
    },
    send: async (command, author) =>
      Result.flatMap(await call("execute", { command, author }), (reply) =>
        reply.ok ? Result.succeed(reply.value) : Result.fail(errorFromReply(reply.error)),
      ),
    snapshot: () => call("snapshot", undefined),
    selection: () => call("selection", undefined),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    describe: () =>
      `bridged to the Loadpath app at ${options.url}: the user watches every change live and may change the study too, so read study_snapshot before assuming the setup is still yours. Each reply ends with the user's selection in the app`,
    close: async () => {
      const ws = socket
      socket = null
      if (ws !== null) ws.close()
    },
  }
}
