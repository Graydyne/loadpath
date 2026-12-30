import {
  type AppHello,
  type LoadpathError,
  type OwnTab,
  RPC_ERROR,
  RPC_PROTOCOL,
  RpcEventSchema,
  type RpcMethod,
  type RpcParams,
  RpcResponseSchema,
  type RpcResult,
  type SessionEvent,
  type TabView,
  acceptApp,
  decodeRpcResult,
  encodeRpcRequest,
  errorFromReply,
  loadpathError,
} from "@loadpath/contracts"
import { LOADPATH_VERSION } from "@loadpath/server"
import { Option, Result, Schema } from "effect"
import { WebSocket } from "ws"
import type { BridgedBackend } from "./backend.ts"

/*
 * The bridged backend: JSON-RPC 2.0 over WebSocket to `loadpath serve` (or the desktop app, which
 * starts the same server), every message encoded and decoded with the RPC_METHODS table. It
 * connects lazily and reconnects on the next call after the app restarts, so an MCP client that
 * starts before the app keeps its tools; every call while no app listens answers AppNotRunning
 * with how to start it. Each connection starts with `hello`: an app of another RPC_PROTOCOL is
 * refused (AppVersionMismatch) before anything else is sent to it.
 */

interface FoundToken {
  readonly token: string
  /** Where it came from ("--token", a file, a socket), for the error when the server refuses it. */
  readonly source: string
}

export interface WsBackendOptions {
  /** ws://127.0.0.1:7878/ */
  readonly url: string
  /**
   * The server's token, looked up at every connection attempt: the app makes a new one each
   * launch (and on Reconnect Agents), and this MCP server outlives both. When there is none, the
   * error to answer with, saying what is listening and how to fix it.
   */
  readonly token: () => Promise<Result.Result<FoundToken, LoadpathError>>
  /** How long a connection attempt may take. Default 2000 ms. */
  readonly connectTimeoutMs?: number
}

const appNotRunning = (url: string, reason: string): LoadpathError =>
  loadpathError(
    "AppNotRunning",
    `No Loadpath app is answering at ${url} (${reason}).`,
    "Start it (open the Loadpath desktop app, or run `loadpath serve`), then call the tool again. Or restart this MCP server with `loadpath mcp --headless` to work without the app.",
  )

const connectionLost = (url: string, reason: string): LoadpathError =>
  loadpathError(
    "AppDisconnected",
    `The Loadpath app at ${url} closed the connection before answering${reason === "" ? "" : ` (${reason})`}; the command may or may not have run.`,
    "Call study_snapshot to see the current study before sending a change again; the next call connects again.",
  )

/** Both ends said the same protocol in `hello`, yet an answer does not read: a bug, not a mismatch. */
const unreadable = (method: string, issue: string): LoadpathError =>
  loadpathError(
    "BridgeError",
    `The Loadpath app answered ${method} with something this MCP server cannot read, though both speak protocol ${RPC_PROTOCOL}: ${issue}`,
    "This is a bug in Loadpath (a message changed shape without a new protocol number). Restart the app and this MCP server; if it persists, use `loadpath mcp --headless`.",
  )

/** This connector, as `hello` answers are compared with it. */
const THIS_CONNECTOR = { version: LOADPATH_VERSION, protocol: RPC_PROTOCOL }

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
  const found = await options.token()
  if (Result.isFailure(found)) return Result.fail(found.failure)
  const { token, source } = found.success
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
          ? `it refused the token from ${source}; the app may have restarted since`
          : `HTTP ${res.statusCode ?? "error"}`,
      ),
    )
  })
}

const decodeResponse = Schema.decodeUnknownOption(Schema.fromJsonString(RpcResponseSchema))
const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(RpcEventSchema))

export interface WsBackend extends BridgedBackend {
  /**
   * Connect now: what the app said in `hello`, or an error when no app answers, and
   * AppVersionMismatch when the one that answers speaks another protocol.
   */
  readonly connect: () => Promise<Result.Result<AppHello, LoadpathError>>
  /**
   * Work in a tab of its own from now on, never in the one the user has in front. After a lost
   * connection, an agent gets a new tab with the next call; a script's calls all fail, because the
   * rest of a script means nothing in another study.
   */
  readonly ownTab: (ask: OwnTab) => Promise<Result.Result<TabView, LoadpathError>>
}

/** The app's answer to one request: a result, or its JSON-RPC error. */
type Answer =
  | { readonly kind: "result"; readonly result: unknown }
  | { readonly kind: "error"; readonly code: number; readonly message: string }

/** Called with the answer, or with why the connection closed first. */
type Pending = (answer: Result.Result<Answer, LoadpathError>) => void

/**
 * One socket and the requests waiting on it: its own, so a socket closing late fails only the
 * calls it carried, never those of the connection that replaced it.
 */
interface Link {
  readonly ws: WebSocket
  readonly waiting: Map<number, Pending>
}

/** A connection whose app speaks this protocol, and what it said in `hello`. */
interface Accepted extends Link {
  readonly app: AppHello
}

/** An answer to `method`, decoded with the RPC table. */
const read = <M extends RpcMethod>(
  method: M,
  reply: Answer,
): Result.Result<RpcResult<M>, LoadpathError> =>
  reply.kind === "error"
    ? Result.fail(rejected(reply.message))
    : Result.mapError(decodeRpcResult(method, reply.result), (e) => unreadable(method, e.message))

export const wsBackend = (options: WsBackendOptions): WsBackend => {
  const listeners = new Set<(event: SessionEvent) => void>()
  let connection: Accepted | null = null
  let connecting: Promise<Result.Result<Accepted, LoadpathError>> | null = null
  let owned: OwnTab | null = null
  let nextId = 1

  const onMessage = (waiting: Link["waiting"], data: unknown) => {
    const text = String(data)
    const event = decodeEvent(text)
    if (Option.isSome(event)) {
      for (const listener of listeners) listener(event.value.params)
      return
    }
    const response = decodeResponse(text)
    if (Option.isNone(response) || typeof response.value.id !== "number") return
    const waiter = waiting.get(response.value.id)
    if (waiter === undefined) return
    waiting.delete(response.value.id)
    const { error, result } = response.value
    waiter(
      Result.succeed(
        error === undefined
          ? { kind: "result", result }
          : { kind: "error", code: error.code, message: error.message },
      ),
    )
  }

  /** Send one request and wait for its answer. */
  const exchange = <M extends RpcMethod>(
    link: Link,
    method: M,
    params: RpcParams<M>,
  ): Promise<Result.Result<Answer, LoadpathError>> => {
    const id = nextId++
    return new Promise((resolve) => {
      link.waiting.set(id, resolve)
      link.ws.send(JSON.stringify(encodeRpcRequest(id, method, params)))
    })
  }

  /** Ask a new connection's app what it speaks; refuse it unless that is this protocol. */
  const greet = async (link: Link): Promise<Result.Result<AppHello, LoadpathError>> => {
    const answer = await exchange(link, "hello", undefined)
    if (Result.isFailure(answer)) return Result.fail(answer.failure)
    const reply = answer.success
    if (reply.kind === "error" && reply.code !== RPC_ERROR.methodNotFound)
      return Result.fail(rejected(reply.message))
    // An app from before the handshake does not know `hello`.
    const said =
      reply.kind === "result"
        ? Option.getOrNull(Result.getSuccess(decodeRpcResult("hello", reply.result)))
        : null
    return acceptApp(said, THIS_CONNECTOR)
  }

  /** Ask the app on `link` for a tab of this connection's own. */
  const takeTab = async (
    link: Link,
    ask: OwnTab,
  ): Promise<Result.Result<TabView, LoadpathError>> => {
    const reply = Result.flatMap(await exchange(link, "ownTab", ask), (a) => read("ownTab", a))
    return Result.flatMap(reply, (r) => (r.ok ? Result.succeed(r.tab) : Result.fail(r.error)))
  }

  /** Open a socket and greet its app: the connection, or why there is none. */
  const accept = async (): Promise<Result.Result<Accepted, LoadpathError>> => {
    if (owned !== null && owned.script !== null)
      return Result.fail(connectionLost(options.url, "the script's tab went with it"))
    const opened = await open(options)
    if (Result.isFailure(opened)) return Result.fail(opened.failure)
    const link: Link = { ws: opened.success, waiting: new Map() }
    const { ws, waiting } = link
    ws.on("message", (data) => onMessage(waiting, data))
    // The app says why when it closes on purpose (Reconnect Agents: 1012 and a reason).
    ws.on("close", (_code, reason) => {
      if (connection?.ws === ws) connection = null
      const lost = connectionLost(options.url, String(reason))
      for (const waiter of waiting.values()) waiter(Result.fail(lost))
      waiting.clear()
    })
    ws.on("error", () => ws.terminate())
    const greeted = await greet(link)
    if (Result.isFailure(greeted)) {
      ws.close()
      return Result.fail(greeted.failure)
    }
    if (owned !== null) {
      const tab = await takeTab(link, { ...owned, show: false })
      if (Result.isFailure(tab)) {
        ws.close()
        return Result.fail(tab.failure)
      }
    }
    const accepted: Accepted = { ...link, app: greeted.success }
    connection = accepted
    void call("subscribe", undefined)
    return Result.succeed(accepted)
  }

  const ensure = (): Promise<Result.Result<Accepted, LoadpathError>> => {
    if (connection !== null && connection.ws.readyState === WebSocket.OPEN)
      return Promise.resolve(Result.succeed(connection))
    connecting ??= accept().finally(() => {
      connecting = null
    })
    return connecting
  }

  /** One method call, its params encoded and its result decoded with the RPC table. */
  const call = async <M extends RpcMethod>(
    method: M,
    params: RpcParams<M>,
  ): Promise<Result.Result<RpcResult<M>, LoadpathError>> => {
    const live = await ensure()
    if (Result.isFailure(live)) return Result.fail(live.failure)
    return Result.flatMap(await exchange(live.success, method, params), (a) => read(method, a))
  }

  return {
    mode: "bridged",
    connect: async () => Result.map(await ensure(), (accepted) => accepted.app),
    ownTab: async (ask) => {
      const live = await ensure()
      if (Result.isFailure(live)) return Result.fail(live.failure)
      const tab = await takeTab(live.success, ask)
      if (Result.isSuccess(tab)) owned = ask
      return tab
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
      `bridged to the Loadpath app at ${options.url}: the user watches every change live and may change the study too: a reply says what they changed since your last call. Each reply ends with the user's selection in the app`,
    close: async () => {
      const closing = connection
      connection = null
      closing?.ws.close()
    },
  }
}
