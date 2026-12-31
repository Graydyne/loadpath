import { timingSafeEqual } from "node:crypto"
import { type IncomingMessage, type ServerResponse, createServer } from "node:http"
import type { Duplex } from "node:stream"
import {
  AgentPortAuthorSchema,
  type AppHello,
  type Author,
  type LoadpathError,
  PersonSchema,
  RPC_ERROR,
  RPC_METHODS,
  RPC_PROTOCOL,
  type RpcId,
  type RpcMethod,
  type RpcParams,
  RpcRequestSchema,
  type RpcResult,
  type SessionEvent,
  SessionEventSchema,
  encodeRpcEvent,
  decodeOrError,
  encodeRpcTabs,
  errorReply,
  isPersonOnlyMethod,
  isRpcMethod,
  loadpathError,
} from "@loadpath/contracts"
import { type Workspace, type WorkspaceClient, workspaceOf } from "@loadpath/session-core"
import { Result, Schema } from "effect"
import { type WebSocket, WebSocketServer } from "ws"
import type { Session } from "./session.ts"
import { LOADPATH_VERSION } from "./version.ts"
import { TOKEN_NEEDED } from "./health.ts"
import { messageText } from "./ws-text.ts"

/*
 * Process mode: the session over WebSocket JSON-RPC 2.0 plus HTTP blob downloads, on loopback
 * only. Requests whose Host or Origin is not loopback are refused (DNS-rebinding defence), and a
 * bearer token, made per launch by the host, gates everything.
 *
 *   WS  /            the methods of RPC_METHODS (@loadpath/contracts), with notifications
 *                    {method: "event", params} after subscribe
 *   GET /blob/:id       raw bytes (application/octet-stream)
 *   GET /blob/:id/meta  {id, dtype, length, itemSize, bytes, contentType}
 *   GET /thumb/:file.png a project's picture (image/png), named in project.list
 *   GET /health         {ok: true}, with the app's update when the desktop app serves it
 *   OPTIONS *           CORS preflight for loopback (and allowed) origins; needs no token, since
 *                       browsers never send Authorization on a preflight
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

interface ServerCommon {
  /** 0 picks a free port. */
  readonly port: number
  /** Loopback only: "127.0.0.1" (default), "::1" or "localhost". */
  readonly host?: string
  /**
   * Every request needs `Authorization: Bearer <token>` or `?token=<token>`. Hosts make one per
   * launch (`newToken`); there is no token-less server.
   */
  readonly token: string
  /**
   * Who everyone connected here is, whatever they say. "person": the Loadpath window, so its token
   * goes to that page alone and never to a file. "agent": the agent port, whose token any program
   * of this user can read; nothing sent to it is a person's. No default: each server says which.
   */
  readonly actsAs: "person" | "agent"
  /** Extra browser origins to accept besides http(s)://localhost|127.0.0.1|[::1]:*. */
  readonly allowedOrigins?: readonly string[]
  /** Called with the number of open WebSocket connections whenever it changes. */
  readonly onClientsChanged?: (clients: number) => void
  /**
   * The command that starts the MCP connector of this same build (the app's
   * Resources/cli/loadpath, or the `loadpath` serving), told to connectors of another protocol as
   * the fix in `hello`; null when this build has no such command.
   */
  readonly connector: string | null
}

/** What is served: study tabs (the app, `loadpath serve`), or one session as a single tab. */
export type ServerOptions = ServerCommon &
  ({ readonly workspace: Workspace } | { readonly session: Session })

export interface RunningServer {
  readonly port: number
  readonly host: string
  /** ws://host:port/ */
  readonly url: string
  /**
   * Stop serving. With a `goodbye` (at most 123 bytes), each client is first closed with code 1012
   * (service restart) and that reason, so an agent can say why and connect again.
   */
  readonly close: (goodbye?: string) => Promise<void>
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

const TOKEN_REFUSED = `Missing or wrong token. ${TOKEN_NEEDED}, as \`Authorization: Bearer <token>\` or \`?token=<token>\`. \`loadpath mcp\` reads it from the agent-token-<port> file that \`loadpath serve\` and the desktop app write (readable only by you).`

/** The bearer token: as a header or a ?token= query parameter. */
const tokenGate = (req: IncomingMessage, options: ServerOptions): Gate => {
  const auth = req.headers.authorization
  const bearer = auth?.startsWith("Bearer ") === true ? auth.slice("Bearer ".length) : null
  const query = new URL(req.url ?? "/", "http://localhost").searchParams.get("token")
  return tokenMatches(options.token, bearer) || tokenMatches(options.token, query)
    ? { ok: true }
    : { ok: false, status: 401, reason: TOKEN_REFUSED }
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

/**
 * A blob or picture is asked for with the token in its URL, and a browser's disk cache keeps URLs:
 * stored, the window's token would lie in a file under the app's user data for any program to read.
 */
const NOT_STORED = "no-store"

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

/** The JSON form of an event, as the `event` notification carries it. */
export const encodeEvent = (event: SessionEvent): unknown =>
  Schema.encodeSync(SessionEventSchema)(event)

// ---------------------------------------------------------------------------------------------
// JSON-RPC 2.0, one handler per entry of RPC_METHODS

interface Connection {
  /** What `hello` answers. */
  readonly hello: AppHello
  readonly actsAs: ServerOptions["actsAs"]
  readonly workspace: Workspace
  /** This socket's client: its commands, snapshot and events are its tab's. */
  readonly client: WorkspaceClient
  readonly subscribe: () => void
  readonly unsubscribe: () => void
}

type Handlers = {
  readonly [M in RpcMethod]: (params: RpcParams<M>, c: Connection) => Promise<RpcResult<M>>
}

const notAPerson = (): LoadpathError =>
  loadpathError(
    "InvalidAuthor",
    'The agent port takes commands from an agent or a script only: the author must be {"kind": "agent", "name": "..."} or {"kind": "script", "name": "..."}.',
    'Send {"kind": "agent"} with your own name. What only a person may do is done in the Loadpath window.',
  )

/**
 * Who a command is from, by the server it came to. The agent port keeps the name a client gives and
 * cannot read a person's author at all; the window's server takes a person's and nothing else's.
 */
const authorOn = (c: Connection, sent: unknown): Result.Result<Author, LoadpathError> =>
  c.actsAs === "agent"
    ? Result.mapError(Schema.decodeUnknownResult(AgentPortAuthorSchema)(sent), notAPerson)
    : decodeOrError(PersonSchema, sent, {
        what: "author",
        code: "InvalidAuthor",
        example: { kind: "human", name: "Maya" },
      })

const HANDLERS: Handlers = {
  hello: async (_, c) => c.hello,
  execute: async ({ command, author }, c) => {
    const by = authorOn(c, author)
    return Result.isSuccess(by)
      ? c.client.execute(command, by.success)
      : { ok: false, error: errorReply(by.failure) }
  },
  snapshot: async (_, c) => c.client.session().snapshot(),
  subscribe: async (_, c) => {
    c.subscribe()
    return { subscribed: true }
  },
  unsubscribe: async (_, c) => {
    c.unsubscribe()
    return { subscribed: false }
  },
  select: async (selection, c) => c.client.select(selection),
  viewer: async (report, c) => {
    c.client.viewer(report)
    return { viewing: true }
  },
  selection: async (_, c) => c.client.session().selection(),
  tabs: async (_, c) => c.workspace.tabs(),
  ownTab: async (ask, c) =>
    Result.match(await c.client.ownTab(ask), {
      onSuccess: (tab) => ({ ok: true as const, tab }),
      onFailure: (error) => ({ ok: false as const, error }),
    }),
  recovery: async (_, c) => c.client.session().recovery.offer(),
  recoveryRestore: async (_, c) => c.client.session().recovery.restore(),
  recoveryDiscard: async (_, c) => {
    await c.client.session().recovery.discard("offered")
    return { discarded: true }
  },
}

const rpcError = (id: RpcId, code: number, message: string) => ({
  jsonrpc: "2.0" as const,
  id,
  error: { code, message },
})

const issueText = (error: Schema.SchemaError): string => error.message

/** One method call: params decoded and the result encoded with the method's schemas. */
const call = async <M extends RpcMethod>(
  method: M,
  rawParams: unknown,
  c: Connection,
): Promise<Result.Result<unknown, { readonly code: number; readonly message: string }>> => {
  const entry = RPC_METHODS[method]
  const params = Schema.decodeUnknownResult(entry.params as Schema.Codec<RpcParams<M>, unknown>)(
    rawParams,
  )
  if (Result.isFailure(params)) {
    return Result.fail({
      code: RPC_ERROR.invalidParams,
      message: `Invalid params for ${method}: ${issueText(params.failure)}`,
    })
  }
  const handler: (p: RpcParams<M>, c: Connection) => Promise<RpcResult<M>> = HANDLERS[method]
  const result = await handler(params.success, c)
  return Result.succeed(
    Schema.encodeSync(entry.result as Schema.Codec<RpcResult<M>, unknown>)(result),
  )
}

const handleRequest = async (message: unknown, c: Connection): Promise<unknown> => {
  const request = Schema.decodeUnknownResult(RpcRequestSchema)(message)
  if (Result.isFailure(request)) {
    return rpcError(
      null,
      RPC_ERROR.invalidRequest,
      'Invalid request: expected {jsonrpc: "2.0", method, params?, id?}.',
    )
  }
  const { method, params } = request.success
  const id = request.success.id ?? null
  // A notification (no id) gets no reply.
  const reply = (r: unknown) => (request.success.id === undefined ? undefined : r)
  if (!isRpcMethod(method)) {
    return reply(
      rpcError(
        id,
        RPC_ERROR.methodNotFound,
        `Unknown method "${method}". Methods: ${Object.keys(RPC_METHODS).join(", ")}.`,
      ),
    )
  }
  if (c.actsAs !== "person" && isPersonOnlyMethod(method))
    return reply(
      rpcError(
        id,
        RPC_ERROR.personOnly,
        `${method} is the Loadpath window's: agents cannot send it.`,
      ),
    )
  const result = await call(method, params, c)
  return reply(
    Result.isSuccess(result)
      ? { jsonrpc: "2.0", id, result: result.success }
      : rpcError(id, result.failure.code, result.failure.message),
  )
}

const attachRpc = (
  socket: WebSocket,
  { workspace, hello, actsAs }: Pick<Connection, "workspace" | "hello" | "actsAs">,
  onClose: () => void,
) => {
  const client = workspace.connect()
  let stop: (() => void) | null = null
  const send = (message: unknown) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
  }
  const connection: Connection = {
    hello,
    actsAs,
    workspace,
    client,
    subscribe: () => {
      if (stop !== null) return
      const events = client.subscribe((event) => send(encodeRpcEvent(event)))
      const tabs = workspace.onTabs((view) => send(encodeRpcTabs(view)))
      stop = () => {
        events()
        tabs()
      }
    },
    unsubscribe: () => {
      stop?.()
      stop = null
    },
  }
  socket.on("message", (data) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(messageText(data))
    } catch {
      socket.send(
        JSON.stringify(rpcError(null, RPC_ERROR.parse, "Parse error: the message is not JSON.")),
      )
      return
    }
    const work = Array.isArray(parsed)
      ? Promise.all(parsed.map((m: unknown) => handleRequest(m, connection))).then((rs) => {
          const replies = rs.filter((r) => r !== undefined)
          return replies.length === 0 ? undefined : replies
        })
      : handleRequest(parsed, connection)
    work.then(
      (reply) => {
        if (reply !== undefined && socket.readyState === socket.OPEN)
          socket.send(JSON.stringify(reply))
      },
      (error: unknown) => {
        socket.send(
          JSON.stringify(rpcError(null, RPC_ERROR.internal, `Internal error: ${String(error)}`)),
        )
      },
    )
  })
  socket.on("close", () => {
    connection.unsubscribe()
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
  if (options.token === "") throw new Error("A Loadpath server needs a non-empty token.")
  const workspace = "workspace" in options ? options.workspace : workspaceOf(options.session)
  const hello: AppHello = {
    version: LOADPATH_VERSION,
    protocol: RPC_PROTOCOL,
    connector: options.connector,
  }

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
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
      const update = workspace.update()
      sendJson(res, 200, update === null ? { ok: true } : { ok: true, update }, cors)
      return
    }
    const thumb = /^\/thumb\/([0-9a-f]+-[0-9a-f]+-(?:dark|light)\.png)$/.exec(path)
    if (thumb?.[1] !== undefined) {
      // A project's picture.
      const bytes = await workspace.picture(thumb[1])
      if (bytes === null) {
        sendJson(res, 404, { error: "No such picture; list the projects again." }, cors)
        return
      }
      res.writeHead(200, {
        ...cors,
        "Content-Type": "image/png",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": NOT_STORED,
      })
      res.end(bytes)
      return
    }
    const match = /^\/blob\/([A-Za-z0-9_.-]+)(\/meta)?$/.exec(path)
    const blob = match?.[1] === undefined ? undefined : workspace.blob(match[1])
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
      "Cache-Control": NOT_STORED,
      "X-Loadpath-Dtype": blob.meta.dtype,
      "X-Loadpath-Item-Size": String(blob.meta.itemSize),
      "Access-Control-Expose-Headers": "X-Loadpath-Dtype, X-Loadpath-Item-Size",
    })
    res.end(blob.data)
  }
  // Node does not wait for a request handler's promise: a throw in one would be an unhandled
  // rejection and the request would hang. It is answered 500 here instead.
  const http = createServer((req, res) => {
    answer(req, res).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (res.headersSent) res.destroy()
      else sendJson(res, 500, { error: `Internal error: ${message}` }, corsHeaders(req, options))
    })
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
      const status = allowed.status === 401 ? "401 Unauthorized" : `${allowed.status} Forbidden`
      socket.write(
        `HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n${allowed.reason}`,
      )
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      attachRpc(ws, { workspace, hello, actsAs: options.actsAs }, () => clientsChanged(-1))
      clientsChanged(1)
    })
  })

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject)
    http.listen(options.port, host, () => resolve())
  })
  const address = http.address()
  if (address === null || typeof address === "string")
    throw new Error("The server is not on a TCP port.")
  const { port } = address
  const urlHost = host === "::1" ? "[::1]" : host
  return {
    port,
    host,
    url: `ws://${urlHost}:${port}/`,
    close: async (goodbye) => {
      if (goodbye !== undefined) await sayGoodbye(wss, goodbye)
      await new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate()
        wss.close()
        http.close(() => resolve())
        http.closeAllConnections()
      })
    },
  }
}

/** WebSocket close code 1012: the service is restarting; the client should connect again. */
const SERVICE_RESTART = 1012

/** Close every client with `reason`, waiting a moment for each to close back. */
const sayGoodbye = async (wss: WebSocketServer, reason: string): Promise<void> => {
  const clients = [...wss.clients]
  const closed = clients.map(
    (c) => new Promise<void>((resolve) => c.once("close", () => resolve())),
  )
  for (const client of clients) client.close(SERVICE_RESTART, reason)
  await Promise.race([Promise.all(closed), new Promise((resolve) => setTimeout(resolve, 1000))])
}
