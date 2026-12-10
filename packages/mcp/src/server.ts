import {
  type Author,
  type CommandName,
  commandClient,
  loadpathError,
  MAX_INPUT_TEXT,
  inputShapeError,
  quoteInput,
} from "@loadpath/contracts"
import { CLIENT_INFO_META_KEY, McpServer } from "@modelcontextprotocol/server"
import { Result } from "effect"
import type { Backend } from "./backend.ts"
import { instructionsFor } from "./instructions.ts"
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
  readonly backend: Backend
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

/** What tools/call answers: the reply's MCP fields only. */
const result = (reply: ToolReply) => ({
  content: [...reply.content],
  ...(reply.structuredContent === undefined ? {} : { structuredContent: reply.structuredContent }),
  ...(reply.isError === true ? { isError: true } : {}),
})

export const createMcpServer = (options: McpServerOptions): McpServer => {
  const { backend } = options
  const mcp = new McpServer(
    { name: "loadpath", version: options.version },
    {
      capabilities: { tools: {}, resources: {}, prompts: {} },
      instructions: `${instructionsFor(backend.mode)}\n\nBackend: ${backend.describe()}.`,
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

  const tools = toolsFor(backend.mode)
  const toolFor = (cmd: CommandName): string | undefined =>
    tools.find((t) => t.sends.includes(cmd))?.name
  /** Commands whose tools only a session bridged to the app lists. */
  const appCommands = TOOLS.filter((t) => !tools.includes(t)).flatMap((t) => t.sends)

  const named = handleNamer(backend)
  const userChanges = followUserChanges(backend)
  const partChanges = followPartChanges(backend)
  /**
   * Bridged, every reply carries what the user changed since the agent's last call and their
   * selection in the app; headless has neither. Then every feature it names gets its handle.
   */
  const selected = async (answer: ToolReply): Promise<ToolReply> => {
    // Headless or bridged, the part's file can change between calls. Each call answers once.
    const reply = partChanges.withChanges(answer)
    partChanges.callEnded()
    if (backend.mode === "headless") return named(asCalls(reply))
    const view = await backend.selection()
    const changed = userChanges.withChanges(reply)
    return named(asCalls(Result.isSuccess(view) ? withSelection(changed, view.success) : changed))
  }
  /** Fixes written as commands another tool takes become that tool's call. */
  const asCalls = (reply: ToolReply): ToolReply =>
    reply.textIsJson === true
      ? reply
      : {
          ...reply,
          content: reply.content.map((b) =>
            b.type === "text" ? { ...b, text: asToolCalls(b.text, tools) } : b,
          ),
        }

  server.setRequestHandler("tools/list", async () => ({
    tools: tools.map((t) => ({
      name: t.name,
      title: t.annotations.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: t.annotations,
    })),
  }))

  server.setRequestHandler("tools/call", async (request, ctx) => {
    partChanges.callStarted()
    userChanges.callStarted()
    const name = request.params.name
    const tool = tools.find((t) => t.name === name)
    if (tool === undefined) {
      const appOnly = TOOLS.some((t) => t.name === name)
      const reply = await selected(
        failure(
          appOnly
            ? loadpathError(
                "UnknownTool",
                `${name} acts on the Loadpath app, and this session is headless: no app shows it.`,
                "Say in your answer what the user should look at. To show them in the app, they open it and register the server with loadpath mcp --connect.",
              )
            : loadpathError(
                "UnknownTool",
                `There is no tool ${quoteInput(name)}.`,
                `Use one of ${tools.map((t) => t.name).join(", ")}.`,
              ),
        ),
      )
      return result(reply)
    }
    const author: Author = {
      kind: "agent",
      name: options.agentName ?? agentName(clientName(ctx.mcpReq.envelope)),
    }
    const progressToken = ctx.mcpReq["_meta"]?.progressToken
    const signal = ctx.mcpReq.signal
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
          await ctx.mcpReq.notify({
            method: "notifications/progress",
            params: { progressToken, progress: pct, total: 100, message },
          })
        } catch {
          // A client that went away does not stop the job.
        }
      },
    }
    const args: Args = isRecord(request.params.arguments) ? request.params.arguments : {}
    // Arguments nested too deep or with a text longer than any field takes are refused before
    // any tool reads them.
    const shape = inputShapeError(args, {
      what: `${tool.name} arguments`,
      code: "InvalidArguments",
      maxText: MAX_INPUT_TEXT,
    })
    if (shape !== null) return result(await selected(failure(shape)))
    try {
      return result(await selected(await tool.run(args, toolContext)))
    } catch (error) {
      const reply = await selected(
        failure(
          loadpathError(
            "InternalError",
            `${tool.name} failed unexpectedly: ${error instanceof Error ? error.message : String(error)}.`,
            "Call study_snapshot to see the study state; if this repeats, restart the MCP server and report the bug.",
          ),
        ),
      )
      return result(reply)
    }
  })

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
