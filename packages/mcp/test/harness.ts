import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import type { JsonSchemaObject } from "@loadpath/contracts"
import { type Session, type SessionOptions, createSession } from "@loadpath/server"
import { Client, InMemoryTransport } from "@modelcontextprotocol/client"
import { fromJsonSchema } from "@modelcontextprotocol/server"
import { Result } from "effect"
import { type Backend, createMcpServer, sessionBackend } from "../src/index.ts"

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
export const example = (name: string) => join(EXAMPLES, `${name}.step`)

/** A session without the app, as `loadpath mcp --headless` starts it. */
export const HEADLESS = {
  mode: "headless",
  headless: { reason: "flag", why: "--headless was given" },
} as const

/** Where `value` breaks `schema`, by the MCP SDK's JSON Schema validator: empty when it conforms. */
export const schemaIssues = async (
  schema: JsonSchemaObject,
  value: unknown,
): Promise<readonly { readonly message: string; readonly path?: unknown }[]> => {
  const result = await fromJsonSchema(schema)["~standard"].validate(value)
  return "issues" in result && result.issues !== undefined ? result.issues : []
}

/** A new folder in the study folder, where agents may write. */
export const folderIn = (workDir: string, name: string): string => {
  const dir = join(workDir, name)
  mkdirSync(dir)
  return dir
}

export interface Reply {
  readonly text: string
  readonly isError: boolean
  readonly images: readonly { readonly data: string; readonly mimeType: string }[]
  /** resource_link blocks: files the tool wrote, by URI. */
  readonly links: readonly {
    readonly uri: string
    readonly name: string
    readonly mimeType?: string
  }[]
  readonly structured: unknown
}

export interface Harness {
  readonly client: Client
  readonly session: Session
  readonly workDir: string
  readonly call: (
    name: string,
    args?: Record<string, unknown>,
    onProgress?: (progress: number, message: string | undefined) => void,
    signal?: AbortSignal,
  ) => Promise<Reply>
  /** Watch every JSON-RPC message the server sends the client (notifications included). */
  readonly onServerMessage: (listener: (message: { readonly method?: string }) => void) => void
  readonly close: () => Promise<void>
}

/**
 * The session as a server bridged to the app sees it (`loadpath mcp --connect`): every tool is
 * listed and every reply carries the user's selection in the app.
 */
const appBackend = (session: Session, workDir: string): Backend => ({
  ...sessionBackend(session, workDir, HEADLESS.headless),
  mode: "bridged",
  selection: () => Promise.resolve(Result.succeed(session.selection())),
  describe: () => "bridged to the Loadpath app (an in-process session in these tests)",
})

/** How long a test's tool call may take before the client gives up on it. */
const CALL_TIMEOUT_MS = 600_000

/**
 * An MCP server over a fresh session, with an SDK client connected in memory: headless, or with
 * `app`, bridged to the app.
 *
 * A long call (study_run, study_sweep) waits for its job as long as the client waits for the call,
 * so a reply is the job's answer however loaded the machine is. A test of the "still running:"
 * answer passes a `waitMs` shorter than its job.
 */
export const connect = async (
  options: {
    waitMs?: number
    agentName?: string
    app?: boolean
    /** More session options (folder limits): the study folder is always a fresh one. */
    session?: Omit<SessionOptions, "workDir">
  } = {},
): Promise<Harness> => {
  const workDir = tempDir("loadpath-mcp-test-")
  const session = createSession({ ...options.session, workDir })
  whenDone(session.close)
  const server = createMcpServer({
    backend:
      options.app === true
        ? appBackend(session, workDir)
        : sessionBackend(session, workDir, HEADLESS.headless),
    waitMs: options.waitMs ?? CALL_TIMEOUT_MS,
    version: "0.0.0-test",
    ...(options.agentName === undefined ? {} : { agentName: options.agentName }),
  })
  const client = new Client({ name: "test-client", version: "1.0.0" })
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
  await server.connect(serverEnd)
  await client.connect(clientEnd)
  const listeners: ((message: { readonly method?: string }) => void)[] = []
  // The transport's API is its onmessage slot, which the client has just filled: wrap it.
  const deliver = clientEnd.onmessage
  // oxlint-disable-next-line unicorn/prefer-add-event-listener
  clientEnd.onmessage = (message, extra) => {
    const method = "method" in message ? { method: message.method } : {}
    for (const l of listeners) l(method)
    deliver?.(message, extra)
  }
  return {
    client,
    session,
    workDir,
    call: async (name, args = {}, onProgress, signal) => {
      const result = await client.callTool(
        { name, arguments: args },
        {
          timeout: CALL_TIMEOUT_MS,
          ...(signal === undefined ? {} : { signal }),
          ...(onProgress === undefined
            ? {}
            : { onprogress: (p) => onProgress(p.progress, p.message) }),
        },
      )
      const content = result.content
      const text = content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n")
      if (options.waitMs === undefined && text.startsWith("still running:"))
        throw new Error(`${name} was still running after ${CALL_TIMEOUT_MS / 1000} s: ${text}`)
      return {
        text,
        isError: result.isError === true,
        images: content.flatMap((c) =>
          c.type === "image" ? [{ data: c.data, mimeType: c.mimeType }] : [],
        ),
        links: content.flatMap((c) =>
          c.type === "resource_link"
            ? [
                {
                  uri: c.uri,
                  name: c.name,
                  ...(c.mimeType === undefined ? {} : { mimeType: c.mimeType }),
                },
              ]
            : [],
        ),
        structured: result.structuredContent,
      }
    },
    onServerMessage: (listener) => {
      listeners.push(listener)
    },
    close: async () => {
      await client.close()
      await server.close()
    },
  }
}

/** The L bracket of scenario 1, set up through study_apply, with a coarse mesh for speed. */
export const BRACKET_SETUP = [
  { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole", normal: "+Z" } } },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "0.5 mm" },
  { cmd: "mesh.set", size: "4 mm" },
]
