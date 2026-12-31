import {
  type AgentPortAuthor,
  type CommandName,
  commandClient,
  loadpathError,
  MAX_INPUT_TEXT,
  inputShapeError,
  quoteInput,
} from "@loadpath/contracts"
import { workingHeadless } from "@loadpath/text"
import { CLIENT_INFO_META_KEY, McpServer, type ServerContext } from "@modelcontextprotocol/server"
import { Result } from "effect"
import { type AppWatch, followApp, opensStudy } from "./app-watch.ts"
import type { Backend } from "./backend.ts"
import { instructionsFor } from "./instructions.ts"
import { withNote } from "./notes.ts"
import { PROMPTS } from "./prompts.ts"
import { markupTools } from "./tools/markups.ts"
import { referenceTools, SKILL_NAME, SKILL_URI, skillText } from "./tools/reference.ts"
import { resultTools } from "./tools/results.ts"
import { setupTools } from "./tools/setup.ts"
import { tabTools } from "./tools/tabs.ts"
import { viewTools } from "./tools/view.ts"
import { handleNamer } from "./handles.ts"
import { withSelection } from "./selection.ts"
import { followUserChanges } from "./user-changes.ts"
import { followPartChanges } from "./part-changes.ts"
import { asToolCalls } from "./tool-calls.ts"
import { type Args, type ToolContext, type ToolDef, type ToolReply, failure } from "./tool.ts"

/** Every tool, as a session bridged to the app lists them. */
export const TOOLS: readonly ToolDef[] = [
  ...setupTools,
  ...resultTools,
  ...viewTools,
  ...markupTools,
  ...tabTools,
  ...referenceTools,
]

/** Tools that act on the app: its view, and its study tabs. */
const APP_TOOLS: readonly ToolDef[] = [...viewTools, ...tabTools]

/**
 * The tools a session lists. The view and tab tools act only on the app: headless, no app shows
 * the session and it has one study, so they would change nothing and only crowd the agent's list.
 */
export const toolsFor = (mode: Backend["mode"]): readonly ToolDef[] =>
  mode === "bridged" ? TOOLS : TOOLS.filter((t) => !APP_TOOLS.includes(t))

export interface McpServerOptions {
  /** Where the session starts; `app` may move it to the app later. */
  readonly backend: Backend
  /** For a session headless only because no app answered: how to find one that opens later. */
  readonly app?: AppWatch
  /**
   * How long study_run, study_sweep and results_summary wait before answering "still running"
   * (the job keeps going). Keep it under the client's tool timeout. Default 50 s.
   */
  readonly waitMs?: number
  /** Name recorded as the author of agent commands; default: the MCP client's name. */
  readonly agentName?: string
  /** The app version the server reports to clients (LOADPATH_VERSION in @loadpath/server). */
  readonly version: string
}

/** Friendly names for well-known clients, as reports and the study tree show them. */
const CLIENT_NAMES: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  "claude-ai": "Claude",
  "codex-mcp-client": "Codex",
  codex: "Codex",
  cursor: "Cursor",
  "cursor-vscode": "Cursor",
}

export const agentName = (clientName: string | undefined): string => {
  if (clientName === undefined || clientName.trim() === "") return "MCP agent"
  return CLIENT_NAMES[clientName] ?? clientName
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

type CallRequest = ServerContext["mcpReq"]

/** What tools/call answers: the reply's MCP fields only. */
const result = (reply: ToolReply) => ({
  content: [...reply.content],
  ...(reply.structuredContent === undefined ? {} : { structuredContent: reply.structuredContent }),
  ...(reply.isError === true ? { isError: true } : {}),
})

/** Everything that follows one backend; made anew when the session moves to the app. */
const attach = (backend: Backend) => {
  const tools = toolsFor(backend.mode)
  return {
    backend,
    tools,
    toolFor: (cmd: CommandName): string | undefined =>
      tools.find((t) => t.sends.includes(cmd))?.name,
    /** Commands whose tools only a session bridged to the app lists. */
    appCommands: TOOLS.filter((t) => !tools.includes(t)).flatMap((t) => t.sends),
    named: handleNamer(backend),
    userChanges: followUserChanges(backend),
    partChanges: followPartChanges(backend),
  }
}
type Attached = ReturnType<typeof attach>

/** Fixes written as commands another tool takes become that tool's call. */
const inToolCalls = (reply: ToolReply, tools: readonly ToolDef[]): ToolReply =>
  reply.textIsJson === true
    ? reply
    : {
        ...reply,
        content: reply.content.map((b) =>
          b.type === "text" ? { ...b, text: asToolCalls(b.text, tools) } : b,
        ),
      }

/** What the next reply says about the app, on top of its answer. */
const withAppNote = (reply: ToolReply, note: string | null): ToolReply =>
  note === null ? reply : withNote(reply, { line: note, field: "app", value: note })

export const createMcpServer = (options: McpServerOptions): McpServer => {
  const mcp = new McpServer(
    { name: "loadpath", version: options.version },
    {
      // The view and tab tools are listed once the session is in the app.
      capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} },
      instructions: `${instructionsFor(options.backend)}\n\nBackend: ${options.backend.describe()}.`,
    },
  )
  // The protocol-level server: the tools are listed by hand, each with its own JSON Schema whose
  // words count against the description budget, rather than registered with schemas to convert.
  const server = mcp.server

  const clientName = (envelope: unknown): string | undefined => {
    const info = isRecord(envelope) ? envelope[CLIENT_INFO_META_KEY] : undefined
    if (isRecord(info) && typeof info["name"] === "string") return info["name"]
    // A 2025-era client names itself only in initialize; the SDK has no other way to read it.
    // oxlint-disable-next-line typescript/no-deprecated
    return server.getClientVersion()?.name
  }

  let live = attach(options.backend)
  /** For the next reply only. The first of a headless session says that nobody sees it. */
  let note: string | null =
    options.backend.mode === "headless" ? workingHeadless(options.backend.headless) : null
  const lookForApp = followApp(options.app)
  let running = 0
  let entering: Promise<unknown> = Promise.resolve()
  /**
   * Let a call in, one at a time: with no other call running, the session may first move to an app
   * that has opened. The answer is what the call works with to its end.
   */
  const enter = (opens: boolean, author: AgentPortAuthor): Promise<Attached> => {
    const entered = entering.then(async () => {
      if (running === 0) {
        const look = await lookForApp(live.backend, opens, author)
        note = look.note ?? note
        if (look.backend !== live.backend) {
          live = attach(look.backend)
          await server.sendToolListChanged()
        }
      }
      running += 1
      return live
    })
    entering = entered.catch(() => undefined)
    return entered
  }

  /**
   * Bridged, every reply carries what the user changed since the agent's last call and their
   * selection in the app; headless has neither. Then every feature it names gets its handle.
   */
  const selected = async (at: Attached, given: ToolReply): Promise<ToolReply> => {
    const { backend, partChanges, userChanges, named } = at
    const answer = withAppNote(given, note)
    note = null
    const asCalls = (reply: ToolReply) => inToolCalls(reply, at.tools)
    // Headless or bridged, the part's file can change between calls. Each call answers once.
    const reply = partChanges.withChanges(answer)
    partChanges.callEnded()
    if (backend.mode === "headless") return named(asCalls(reply))
    const view = await backend.selection()
    const changed = userChanges.withChanges(reply)
    return named(asCalls(Result.isSuccess(view) ? withSelection(changed, view.success) : changed))
  }
  server.setRequestHandler("tools/list", async () => ({
    tools: live.tools.map((t) => ({
      name: t.name,
      title: t.annotations.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: t.annotations,
    })),
  }))

  server.setRequestHandler("tools/call", async (request, ctx) => {
    const { name } = request.params
    const author: AgentPortAuthor = {
      kind: "agent",
      name: options.agentName ?? agentName(clientName(ctx.mcpReq.envelope)),
    }
    const at = await enter(
      opensStudy(
        TOOLS.find((t) => t.name === name),
        request.params.arguments,
      ),
      author,
    )
    at.partChanges.callStarted()
    at.userChanges.callStarted()
    try {
      const answer = await answerCall(at, name, author, request.params.arguments, ctx.mcpReq)
      return result(await selected(at, answer))
    } finally {
      running -= 1
    }
  })

  /** What a call to `name` answers, before the notes every reply carries. */
  const answerCall = async (
    { backend, tools, toolFor, appCommands }: Attached,
    name: string,
    author: AgentPortAuthor,
    given: unknown,
    req: CallRequest,
  ): Promise<ToolReply> => {
    const tool = tools.find((t) => t.name === name)
    if (tool === undefined) {
      const appOnly = TOOLS.some((t) => t.name === name)
      return failure(
        appOnly
          ? loadpathError(
              "UnknownTool",
              `${name} acts on the Loadpath app, and this session is headless: no app shows it.`,
              options.app === undefined
                ? "Say in your answer what the user should look at. To show them in the app, they register this server again with `loadpath mcp setup <client>`, which starts it without --headless."
                : "Say in your answer what the user should look at, or ask them to open Loadpath: the reply after that says how to carry on there.",
            )
          : loadpathError(
              "UnknownTool",
              `There is no tool ${quoteInput(name)}.`,
              `Use one of ${tools.map((t) => t.name).join(", ")}.`,
            ),
      )
    }
    const progressToken = req["_meta"]?.progressToken
    const signal = req.signal
    const toolContext: ToolContext = {
      backend,
      client: commandClient(backend.send, author),
      author,
      signal,
      waitMs: options.waitMs ?? 50_000,
      toolFor,
      appCommands,
      progress: async (pct, message) => {
        // MCP: progress only for a request that is still active.
        if (progressToken === undefined || signal.aborted) return
        try {
          await req.notify({
            method: "notifications/progress",
            params: { progressToken, progress: pct, total: 100, message },
          })
        } catch {
          // A client that went away does not stop the job.
        }
      },
    }
    const args: Args = isRecord(given) ? given : {}
    // Arguments nested too deep or with a text longer than any field takes are refused before
    // any tool reads them.
    const shape = inputShapeError(args, {
      what: `${tool.name} arguments`,
      code: "InvalidArguments",
      maxText: MAX_INPUT_TEXT,
    })
    if (shape !== null) return failure(shape)
    try {
      return await tool.run(args, toolContext)
    } catch (error) {
      return failure(
        loadpathError(
          "InternalError",
          `${tool.name} failed unexpectedly: ${error instanceof Error ? error.message : String(error)}.`,
          "Call study_snapshot to see the study state; if this repeats, restart the MCP server and report the bug.",
        ),
      )
    }
  }

  server.setRequestHandler("resources/list", async () => ({
    resources: [
      {
        uri: SKILL_URI,
        name: SKILL_NAME,
        title: "Loadpath FEA playbook",
        description:
          "How to set up, run and report a study: selectors, units, verdicts, singularities, and worked examples (bracket, lightweighting with SolidCraft, printed hook). The skill_reference tool returns the same text.",
        mimeType: "text/markdown",
      },
    ],
  }))

  server.setRequestHandler("resources/read", async (request) => {
    if (request.params.uri !== SKILL_URI) {
      throw new Error(`Unknown resource ${request.params.uri}; the only resource is ${SKILL_URI}.`)
    }
    return { contents: [{ uri: SKILL_URI, mimeType: "text/markdown", text: skillText() }] }
  })

  server.setRequestHandler("prompts/list", async () => ({
    prompts: PROMPTS.map((p) => ({
      name: p.name,
      title: p.title,
      description: p.description,
      arguments: p.arguments.map((a) => ({ ...a })),
    })),
  }))

  server.setRequestHandler("prompts/get", async (request) => {
    const prompt = PROMPTS.find((p) => p.name === request.params.name)
    if (prompt === undefined) {
      throw new Error(
        `Unknown prompt ${request.params.name}; prompts: ${PROMPTS.map((p) => p.name).join(", ")}.`,
      )
    }
    return {
      description: prompt.description,
      messages: [
        {
          role: "user",
          content: { type: "text", text: prompt.text(request.params.arguments ?? {}) },
        },
      ],
    }
  })

  return mcp
}
