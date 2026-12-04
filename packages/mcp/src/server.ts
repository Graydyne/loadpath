import { type Author, type CommandName, commandClient, loadpathError } from "@loadpath/contracts"
import { CLIENT_INFO_META_KEY, Server } from "@modelcontextprotocol/server"
import { Result } from "effect"
import type { Backend } from "./backend.ts"
import { INSTRUCTIONS } from "./instructions.ts"
import { PROMPTS } from "./prompts.ts"
import { referenceTools, SKILL_NAME, SKILL_URI, skillText } from "./tools/reference.ts"
import { resultTools } from "./tools/results.ts"
import { setupTools } from "./tools/setup.ts"
import { viewTools } from "./tools/view.ts"
import { handleNamer } from "./handles.ts"
import { withSelection } from "./selection.ts"
import { type Args, type ToolContext, type ToolDef, type ToolReply, failure } from "./tool.ts"

export const TOOLS: readonly ToolDef[] = [
  ...setupTools,
  ...resultTools,
  ...viewTools,
  ...referenceTools,
]

/** The tool that sends `cmd`, from what each tool declares it sends. */
export const toolFor = (cmd: CommandName): string | undefined =>
  TOOLS.find((t) => t.sends.includes(cmd))?.name

export interface McpServerOptions {
  readonly backend: Backend
  /**
   * How long study_run, study_sweep and results_summary wait before answering "still running"
   * (the job keeps going). Keep it under the client's tool timeout. Default 50 s.
   */
  readonly waitMs?: number
  /** Name recorded as the author of agent commands; default: the MCP client's name. */
  readonly agentName?: string
  readonly version?: string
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

export const createMcpServer = (options: McpServerOptions): Server => {
  const { backend } = options
  const server = new Server(
    { name: "loadpath", version: options.version ?? "0.0.0" },
    {
      capabilities: { tools: {}, resources: {}, prompts: {} },
      instructions: `${INSTRUCTIONS}\n\nBackend: ${backend.describe()}.`,
    },
  )

  const clientName = (envelope: unknown): string | undefined => {
    const info = isRecord(envelope) ? envelope[CLIENT_INFO_META_KEY] : undefined
    if (isRecord(info) && typeof info["name"] === "string") return info["name"]
    return server.getClientVersion()?.name
  }

  const named = handleNamer(backend)
  /**
   * Bridged, every reply carries the user's selection in the app; headless has none. Then every
   * feature it names gets its handle.
   */
  const selected = async (reply: ToolReply): Promise<ToolReply> => {
    if (backend.mode === "headless") return named(reply)
    const view = await backend.selection()
    return named(Result.isSuccess(view) ? withSelection(reply, view.success) : reply)
  }

  server.setRequestHandler("tools/list", async () => ({
    tools: TOOLS.map((t) => ({
      name: t.name,
      title: t.annotations.title,
      description: t.description,
      inputSchema: t.inputSchema as { type: "object" },
      annotations: t.annotations,
    })),
  }))

  server.setRequestHandler("tools/call", async (request, ctx) => {
    const tool = TOOLS.find((t) => t.name === request.params.name)
    if (tool === undefined) {
      const reply = await selected(
        failure(
          loadpathError(
            "UnknownTool",
            `There is no tool "${request.params.name}".`,
            `Use one of ${TOOLS.map((t) => t.name).join(", ")}.`,
          ),
        ),
      )
      return { ...reply, content: [...reply.content] }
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
    try {
      const reply = await selected(await tool.run(args, toolContext))
      return { ...reply, content: [...reply.content] }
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
      return { ...reply, content: [...reply.content] }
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

  return server
}
