import { timingSafeEqual } from "node:crypto"
import { type IncomingMessage, type ServerResponse, createServer } from "node:http"
import type { AddressInfo } from "node:net"
import type { Duplex } from "node:stream"
import { HistoryEntrySchema, type SessionEvent, isRecord } from "@loadpath/contracts"
import { Schema } from "effect"
import { type WebSocket, WebSocketServer } from "ws"
import type { Session, SessionClient } from "./session.ts"

/*
 * Process mode: the session over WebSocket JSON-RPC 2.0 plus HTTP blob downloads, on loopback
 * only. Requests whose Host or Origin is not loopback are refused (DNS-rebinding defence), and an
 * optional bearer token gates everything.
 *
 *   WS  /            methods: execute {command, author} → CommandResult, snapshot → StudySnapshot,
 *                    subscribe → {subscribed: true}, then notifications {method: "event", params}
 *   GET /blob/:id       raw bytes (application/octet-stream)
 *   GET /blob/:id/meta  {id, dtype, length, itemSize, bytes, contentType}
 *   GET /health         {ok: true}
 *   OPTIONS *           CORS preflight for loopback (and allowed) origins; needs no token, since
 *                       browsers never send Authorization on a preflight
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

export interface ServerOptions {
  readonly session: Session
  /** 0 picks a free port. */
  readonly port: number
  /** Loopback only: "127.0.0.1" (default), "::1" or "localhost". */
  readonly host?: string
  /** When set, every request needs `Authorization: Bearer <token>` or `?token=<token>`. */
  readonly token?: string
  /** Extra browser origins to accept besides http(s)://localhost|127.0.0.1|[::1]:*. */
  readonly allowedOrigins?: readonly string[]
  /** Called with the number of open WebSocket connections whenever it changes. */
  readonly onClientsChanged?: (clients: number) => void
}

export interface RunningServer {
  readonly port: number
  readonly host: string
  /** ws://host:port/ */
  readonly url: string
  readonly close: () => Promise<void>
}

const hostnameOf = (hostHeader: string): string => {
  if (hostHeader.startsWith("[")) return hostHeader.slice(0, hostHeader.indexOf("]") + 1)
  return hostHeader.split(":")[0] ?? ""
}

const originAllowed = (origin: string, extra: readonly string[]): boolean => {
  if (extra.includes(origin)) return true
  try {
    const url = new URL(origin)
    return (
      (url.protocol === "http:" || url.protocol === "https:") && LOOPBACK_HOSTS.has(url.hostname)
    )
  } catch {
    return false
  }
}

const tokenMatches = (expected: string, given: string | null): boolean => {
  if (given === null) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

type Gate =
  { readonly ok: true } | { readonly ok: false; readonly status: number; readonly reason: string }

/** Host and Origin must be loopback (or an allowed origin): the DNS-rebinding defence. */
const loopbackGate = (req: IncomingMessage, options: ServerOptions): Gate => {
  const host = req.headers.host
  if (host === undefined || !LOOPBACK_HOSTS.has(hostnameOf(host))) {
    return {
      ok: false,
      status: 403,
      reason: "Host must be a loopback address (127.0.0.1, localhost, [::1]).",
    }
  }
  const origin = req.headers.origin
  if (origin !== undefined && !originAllowed(origin, options.allowedOrigins ?? [])) {
    return { ok: false, status: 403, reason: `Origin ${origin} is not allowed.` }
  }
  return { ok: true }
}

/** The bearer token, when the server has one: as a header or a ?token= query parameter. */
const tokenGate = (req: IncomingMessage, options: ServerOptions): Gate => {
  if (options.token === undefined) return { ok: true }
  const auth = req.headers.authorization
  const bearer = auth?.startsWith("Bearer ") === true ? auth.slice("Bearer ".length) : null
  const query = new URL(req.url ?? "/", "http://localhost").searchParams.get("token")
  return tokenMatches(options.token, bearer) || tokenMatches(options.token, query)
    ? { ok: true }
    : { ok: false, status: 401, reason: "Missing or wrong token." }
}

/** Everything but a preflight passes both gates. */
const gate = (req: IncomingMessage, options: ServerOptions): Gate => {
  const loopback = loopbackGate(req, options)
  return loopback.ok ? tokenGate(req, options) : loopback
}

const corsHeaders = (req: IncomingMessage, options: ServerOptions): Record<string, string> => {
  const origin = req.headers.origin
  return origin !== undefined && originAllowed(origin, options.allowedOrigins ?? [])
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        Vary: "Origin",
      }
    : {}
}

const sendJson = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string>,
) => {
  res.writeHead(status, { ...headers, "Content-Type": "application/json" })
  res.end(JSON.stringify(body))
}

/** A CORS preflight: allowed loopback origins get 204 with the CORS headers, no token needed. */
const preflight = (req: IncomingMessage, res: ServerResponse, options: ServerOptions) => {
  const allowed = loopbackGate(req, options)
  if (!allowed.ok) {
    sendJson(res, allowed.status, { error: allowed.reason }, {})
    return
  }
  res.writeHead(204, {
    ...corsHeaders(req, options),
    "Access-Control-Max-Age": "600",
    // Chrome's private network access: a page asking to reach loopback.
    ...(req.headers["access-control-request-private-network"] === "true"
      ? { "Access-Control-Allow-Private-Network": "true" }
      : {}),
  })
  res.end()
}

const encodeHistoryEntry = Schema.encodeSync(HistoryEntrySchema)

/** The JSON form of an event (history entries carry decoded commands in process). */
export const encodeEvent = (event: SessionEvent): unknown =>
  event.type === "command.applied"
    ? { type: event.type, entry: encodeHistoryEntry(event.entry) }
    : event

// ---------------------------------------------------------------------------------------------
// JSON-RPC 2.0

type Id = string | number | null

const rpcError = (id: Id, code: number, message: string, data?: unknown) => ({
  jsonrpc: "2.0" as const,
  id,
  error: data === undefined ? { code, message } : { code, message, data },
})

const rpcResult = (id: Id, result: unknown) => ({ jsonrpc: "2.0" as const, id, result })

const handleRequest = async (
  message: unknown,
  session: Session,
  client: SessionClient,
  subscribe: () => void,
  unsubscribe: () => void,
): Promise<unknown> => {
  if (!isRecord(message) || message["jsonrpc"] !== "2.0" || typeof message["method"] !== "string") {
    return rpcError(
      null,
      -32600,
      'Invalid request: expected {jsonrpc: "2.0", method, params?, id?}.',
    )
  }
  const rawId = message["id"]
  const id: Id = typeof rawId === "string" || typeof rawId === "number" ? rawId : null
  const isNotification = !("id" in message)
  const params = message["params"]
  const reply = (r: unknown) => (isNotification ? undefined : r)
  switch (message["method"]) {
    case "execute": {
      if (!isRecord(params) || !("command" in params)) {
        return reply(rpcError(id, -32602, "execute needs params {command, author}."))
      }
      const result = await client.execute(params["command"], params["author"])
      return reply(
        rpcResult(id, result.ok ? { ...result, events: result.events.map(encodeEvent) } : result),
      )
    }
    case "snapshot":
      return reply(rpcResult(id, session.snapshot()))
    case "subscribe":
      subscribe()
      return reply(rpcResult(id, { subscribed: true }))
    case "unsubscribe":
      unsubscribe()
      return reply(rpcResult(id, { subscribed: false }))
    default:
      return reply(
        rpcError(
          id,
          -32601,
          `Unknown method "${String(message["method"])}". Methods: execute, snapshot, subscribe, unsubscribe.`,
        ),
      )
  }
}

const attachRpc = (socket: WebSocket, session: Session, onClose: () => void) => {
  const client = session.connect()
  let stop: (() => void) | null = null
  const subscribe = () => {
    stop ??= session.subscribe((event) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: encodeEvent(event) }))
      }
    })
  }
  const unsubscribe = () => {
    stop?.()
    stop = null
  }
  socket.on("message", (data) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(String(data))
    } catch {
      socket.send(JSON.stringify(rpcError(null, -32700, "Parse error: the message is not JSON.")))
      return
    }
    const work = Array.isArray(parsed)
      ? Promise.all(
          parsed.map((m: unknown) => handleRequest(m, session, client, subscribe, unsubscribe)),
        ).then((rs) => {
          const replies = rs.filter((r) => r !== undefined)
          return replies.length === 0 ? undefined : replies
        })
      : handleRequest(parsed, session, client, subscribe, unsubscribe)
    work.then(
      (reply) => {
        if (reply !== undefined && socket.readyState === socket.OPEN)
          socket.send(JSON.stringify(reply))
      },
      (error: unknown) => {
        socket.send(JSON.stringify(rpcError(null, -32603, `Internal error: ${String(error)}`)))
      },
    )
  })
  socket.on("close", () => {
    unsubscribe()
    client.close()
    onClose()
  })
}

// ---------------------------------------------------------------------------------------------

export const startServer = async (options: ServerOptions): Promise<RunningServer> => {
  const host = options.host ?? "127.0.0.1"
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `Refusing to listen on ${host}: Loadpath serves loopback only (127.0.0.1, ::1, localhost).`,
    )
  }
  const { session } = options

  const http = createServer((req, res) => {
    if (req.method === "OPTIONS") {
      preflight(req, res, options)
      return
    }
    const cors = corsHeaders(req, options)
    const allowed = gate(req, options)
    if (!allowed.ok) {
      sendJson(res, allowed.status, { error: allowed.reason }, cors)
      return
    }
    if (req.method !== "GET") {
      sendJson(
        res,
        405,
        { error: "Only GET is supported over HTTP; use the WebSocket for commands." },
        cors,
      )
      return
    }
    const path = new URL(req.url ?? "/", "http://localhost").pathname
    if (path === "/health") {
      sendJson(res, 200, { ok: true }, cors)
      return
    }
    const match = /^\/blob\/([A-Za-z0-9_.-]+)(\/meta)?$/.exec(path)
    const blob = match?.[1] === undefined ? undefined : session.blob(match[1])
    if (match === null) {
      sendJson(res, 404, { error: "Not found." }, cors)
      return
    }
    if (blob === undefined) {
      sendJson(
        res,
        404,
        {
          error: "No such blob; it may belong to an older import or run. Fetch the snapshot again.",
        },
        cors,
      )
      return
    }
    if (match[2] !== undefined) {
      sendJson(res, 200, blob.meta, cors)
      return
    }
    res.writeHead(200, {
      ...cors,
      "Content-Type": blob.meta.contentType,
      "Content-Length": String(blob.data.byteLength),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Loadpath-Dtype": blob.meta.dtype,
      "X-Loadpath-Item-Size": String(blob.meta.itemSize),
      "Access-Control-Expose-Headers": "X-Loadpath-Dtype, X-Loadpath-Item-Size",
    })
    res.end(blob.data)
  })

  const wss = new WebSocketServer({ noServer: true })
  let open = 0
  const clientsChanged = (delta: 1 | -1) => {
    open += delta
    options.onClientsChanged?.(open)
  }
  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const allowed = gate(req, options)
    if (!allowed.ok) {
      socket.write(
        `HTTP/1.1 ${allowed.status} Forbidden\r\nConnection: close\r\n\r\n${allowed.reason}`,
      )
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      attachRpc(ws, session, () => clientsChanged(-1))
      clientsChanged(1)
    })
  })

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject)
    http.listen(options.port, host, () => resolve())
  })
  const port = (http.address() as AddressInfo).port
  const urlHost = host === "::1" ? "[::1]" : host
  return {
    port,
    host,
    url: `ws://${urlHost}:${port}/`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate()
        wss.close()
        http.close(() => resolve())
        http.closeAllConnections()
      }),
  }
}
