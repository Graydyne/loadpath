import { chmod, lstat, mkdir, rm, rmdir } from "node:fs/promises"
import { type Server, type Socket, connect, createServer } from "node:net"
import { type AgentEndpoint, type Os, currentOs } from "@loadpath/tools"
import { Option, Schema } from "effect"
import { join } from "node:path"
import {
  type AgentToken,
  AgentTokenSchema,
  agentTokenFile,
  readAgentTokenFile,
} from "./agent-token.ts"

/*
 * The second way to an agent server's token, needing no file: an endpoint only the same OS user
 * can reach (`Os.agentEndpoint`). macOS and Linux: a Unix socket inside a folder of mode 0700 that
 * the user owns (beside the token file, or where that path is too long for a socket, in the short
 * folder the OS keeps for the user alone); connecting needs search permission on that folder, so no other user (root aside)
 * gets in. Windows: a named pipe, whose default ACL lets only the user, SYSTEM and Administrators
 * write to it; others may open it for reading only. A client must first write a request naming the
 * port, so a read-only client never gets an answer. Node exposes no peer credentials, so the
 * folder and the pipe's ACL are the check. docs/ARCHITECTURE.md compares this with the file.
 */

const MAX_REQUEST = 256
const IDLE_MS = 2000

const RequestSchema = Schema.Struct({ port: Schema.Int })
const decodeRequest = Schema.decodeUnknownOption(Schema.fromJsonString(RequestSchema))
const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(AgentTokenSchema))

export interface TokenEndpoint {
  /** The socket's path or the pipe's name, for logs and error messages. */
  readonly where: string
  readonly close: () => Promise<void>
}

/** The socket's folder: made if missing, owned by this user, mode 0700, or this throws. */
const privateFolder = async (dir: string): Promise<void> => {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const info = await lstat(dir)
  if (!info.isDirectory()) throw new Error(`${dir} is not a folder; remove it.`)
  const uid = process.getuid?.()
  if (uid !== undefined && info.uid !== uid)
    throw new Error(`${dir} belongs to another user (uid ${info.uid}); remove it.`)
  await chmod(dir, 0o700)
}

const prepare = async (endpoint: Exclude<AgentEndpoint, { kind: "none" }>): Promise<void> => {
  if (endpoint.kind === "pipe") return
  await privateFolder(endpoint.dir)
  // Only this process can be serving this port, so a socket file here is a crashed server's.
  await rm(endpoint.path, { force: true })
}

const listen = (server: Server, path: string) =>
  new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(path, () => {
      server.off("error", reject)
      resolve()
    })
  })

/** Answer one connection: the token for a request naming `entry.port`, else nothing. */
const answer = (socket: Socket, entry: AgentToken) => {
  let got = ""
  socket.setTimeout(IDLE_MS, () => socket.destroy())
  socket.on("error", () => socket.destroy())
  socket.on("data", (chunk) => {
    got += String(chunk)
    const end = got.indexOf("\n")
    if (end < 0) {
      if (got.length > MAX_REQUEST) socket.destroy()
      return
    }
    const request = decodeRequest(got.slice(0, end))
    if (Option.isSome(request) && request.value.port === entry.port)
      socket.end(`${JSON.stringify(entry)}\n`)
    else socket.destroy()
  })
}

/** Serve `entry` at the endpoint for `dir` and its port until closed. */
export const serveAgentToken = async (
  dir: string,
  entry: AgentToken,
  os: Os = currentOs(),
): Promise<TokenEndpoint> => {
  const endpoint = os.agentEndpoint(dir, entry.port)
  if (endpoint.kind === "none") throw new Error(endpoint.why)
  await prepare(endpoint)
  const server = createServer((socket) => answer(socket, entry))
  await listen(server, endpoint.path)
  if (endpoint.kind === "socket") await chmod(endpoint.path, 0o600)
  return {
    where: endpoint.path,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (endpoint.kind === "pipe") return
      await rm(endpoint.path, { force: true })
      // Another server of this folder may have its socket there: only an empty folder goes.
      await rmdir(endpoint.dir).catch(() => undefined)
    },
  }
}

/** Ask the endpoint for `dir` and `port` for its token; null when nothing answers in time. */
export const askAgentToken = (
  dir: string,
  port: number,
  os: Os = currentOs(),
  timeoutMs = 1000,
): Promise<AgentToken | null> => {
  const endpoint = os.agentEndpoint(dir, port)
  if (endpoint.kind === "none") return Promise.resolve(null)
  return new Promise((resolve) => {
    let got = ""
    const socket = connect(endpoint.path)
    const done = (entry: AgentToken | null) => {
      socket.destroy()
      resolve(entry)
    }
    socket.setTimeout(timeoutMs, () => done(null))
    socket.on("connect", () => socket.write(`${JSON.stringify({ port })}\n`))
    socket.on("data", (chunk) => (got += String(chunk)))
    socket.on("error", () => done(null))
    socket.on("end", () => {
      const entry = decodeEntry(got.trim())
      done(Option.isSome(entry) && entry.value.port === port ? entry.value : null)
    })
  })
}

const endpointPath = (dir: string, port: number, os: Os): string | null => {
  const endpoint = os.agentEndpoint(dir, port)
  return endpoint.kind === "none" ? null : endpoint.path
}

/** Every place `findAgentToken` looks for the server on `port`, in order. */
export const agentTokenPlaces = (dirs: readonly string[], port: number, os: Os = currentOs()) => [
  ...dirs.map((dir) => join(dir, agentTokenFile(port))),
  ...dirs.map((dir) => endpointPath(dir, port, os)).filter((path) => path !== null),
]

export interface FoundToken {
  readonly entry: AgentToken
  /** The file's path, or the socket's or pipe's. */
  readonly from: string
  readonly via: "file" | "endpoint"
}

/**
 * The token of the server on `port` and where it came from: the newest token file in `dirs`, else
 * the first endpoint that answers. Null when neither has it.
 */
export const findAgentToken = async (
  dirs: readonly string[],
  port: number,
  os: Os = currentOs(),
): Promise<FoundToken | null> => {
  const file = await readAgentTokenFile(dirs, port)
  if (file !== null) return { entry: file.entry, from: file.path, via: "file" }
  for (const dir of dirs) {
    const from = endpointPath(dir, port, os)
    const entry = from === null ? null : await askAgentToken(dir, port, os)
    if (from !== null && entry !== null) return { entry, from, via: "endpoint" }
  }
  return null
}
