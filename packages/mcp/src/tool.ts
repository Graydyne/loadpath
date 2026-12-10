import { basename } from "node:path"
import { pathToFileURL } from "node:url"
import {
  REPORT_FILE,
  type Author,
  type CommandClient,
  type CommandName,
  type CommandOutput,
  closestMatches,
  commandCatalog,
  commandInput,
  type JsonSchemaObject,
  type LoadpathError,
  type StudySnapshot,
  type McpCategory,
  errorReply,
  loadpathError,
  withMessage,
  quoteInput,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { Backend } from "./backend.ts"
import { jobEnd } from "./jobs.ts"
import { formatError } from "@loadpath/text"

interface TextBlock {
  readonly type: "text"
  readonly text: string
}
interface ImageBlock {
  readonly type: "image"
  readonly data: string
  readonly mimeType: string
}

/** A file the tool wrote, by file:// URI, instead of its bytes (MCP resource_link). */
export interface ResourceLinkBlock {
  readonly type: "resource_link"
  readonly uri: string
  readonly name: string
  readonly mimeType: string
}

export interface ToolReply {
  readonly content: readonly (TextBlock | ImageBlock | ResourceLinkBlock)[]
  /**
   * Only on `format: "json"` replies. Claude Code shows the model structuredContent instead of
   * the text when both are present, so a readable reply must not carry it.
   */
  readonly structuredContent?: Readonly<Record<string, unknown>>
  /** The text is structuredContent as JSON (format "json"): the two change together. */
  readonly textIsJson?: true
  readonly isError?: boolean
}

export type ErrorReply = ToolReply & { readonly isError: true }

export interface ToolContext {
  readonly backend: Backend
  /** Commands as the agent: every value comes back decoded and typed by its command. */
  readonly client: CommandClient
  /** The agent, named after the MCP client (clientInfo.name). */
  readonly author: Author
  /**
   * Report progress 0..100; a no-op unless the client sent a progress token, and once the
   * client cancelled the request.
   */
  readonly progress: (pct: number, message: string) => Promise<void>
  /** Aborted when the client cancels this request: stop waiting (a run keeps going). */
  readonly signal: AbortSignal
  /** How long a long call (run, sweep) waits before answering "still running". */
  readonly waitMs: number
  /**
   * The tool this session lists that sends `cmd`, if any: the only way a reply may name a tool
   * for a command.
   */
  readonly toolFor: (cmd: CommandName) => string | undefined
  /** Commands whose tools are listed only when bridged to the app (none when they are listed). */
  readonly appCommands: readonly CommandName[]
}

export interface ToolAnnotations {
  readonly title: string
  readonly readOnlyHint: boolean
  readonly destructiveHint: boolean
  readonly idempotentHint: boolean
  readonly openWorldHint: false
}

export type Args = Readonly<Record<string, unknown>>

/** A tool's arguments schema: MCP requires an object at the top. */
export type ToolInputSchema = JsonSchemaObject & { readonly type: "object" }

export interface ToolDef {
  readonly name: string
  /** The commands it sends: how errors name the tool for a command, never by guessing. */
  readonly sends: readonly CommandName[]
  readonly description: string
  readonly inputSchema: ToolInputSchema
  readonly annotations: ToolAnnotations
  readonly run: (args: Args, ctx: ToolContext) => Promise<ToolReply>
}

/**
 * A tool's MCP annotations follow from its category (contracts `McpCategory`, derived from the
 * command's access for a tool that sends one command). Every hint and why is recorded in
 * tool-annotations.json, which a test holds to tools/list.
 */
export const annotations = (title: string, category: McpCategory): ToolAnnotations => ({
  title,
  readOnlyHint: category === "read",
  destructiveHint: category === "replace" || category === "write",
  idempotentHint: category !== "change" && category !== "replace",
  openWorldHint: false,
})

export const text = (t: string): ToolReply => ({ content: [{ type: "text", text: t }] })

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/**
 * The full structured result: as JSON text and as structuredContent (MCP: a tool that returns
 * structured content should also return it serialized). A list or a scalar is wrapped as
 * {"result": value}, since 2025-era clients take only objects.
 */
export const json = (value: unknown): ToolReply => {
  const structuredContent = isObject(value) ? value : { result: value }
  return { ...text(JSON.stringify(value)), structuredContent, textIsJson: true }
}

export const failure = (error: LoadpathError, context?: string): ErrorReply => ({
  content: [{ type: "text", text: formatError(error, context) }],
  isError: true,
})

/** A failure in the reply format the agent asked for; JSON is the shape `loadpath --json` prints. */
export const failureAs = (format: Format, error: LoadpathError, context?: string): ErrorReply =>
  format === "json"
    ? {
        ...json({
          ok: false,
          error: errorReply(
            context === undefined ? error : withMessage(error, `${context} ${error.message}`),
          ),
        }),
        isError: true,
      }
    : failure(error, context)

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".json": "application/json",
  ".png": "image/png",
  // Reports: .html, .pdf, .docx, from the one table report.export names its files by.
  ...Object.fromEntries(Object.values(REPORT_FILE).map((f) => [f.ext, f.mime])),
}

/** Link a file the tool wrote. */
export const fileLink = (path: string): ResourceLinkBlock => {
  const name = basename(path)
  const ext = name.slice(name.lastIndexOf("."))
  return {
    type: "resource_link",
    uri: pathToFileURL(path).href,
    name,
    mimeType: MIME_TYPES[ext] ?? "application/octet-stream",
  }
}

export type Format = "text" | "json"

/** Split a tool's own `format` option from the command fields. */
export const splitFormat = (
  args: Args,
): Result.Result<{ readonly format: Format; readonly rest: Args }, LoadpathError> => {
  const { format, ...rest } = args
  if (format === undefined || format === "text" || format === "json") {
    return Result.succeed({ format: format ?? "text", rest })
  }
  return Result.fail(
    loadpathError(
      "InvalidArguments",
      `"format" must be "text" or "json", got ${quoteInput(format)}.`,
      'Leave "format" out for text, or pass "json".',
    ),
  )
}

export const snapshot = (ctx: ToolContext): Promise<Result.Result<StudySnapshot, LoadpathError>> =>
  ctx.backend.snapshot()

/**
 * Run `cmd` with fields from the agent's arguments. They are checked first, with the session's own
 * errors and fixes; the value comes back decoded and typed by `cmd`.
 */
export const run = async <K extends CommandName>(
  ctx: ToolContext,
  cmd: K,
  fields: Args = {},
): Promise<Result.Result<CommandOutput<K>, LoadpathError>> => {
  const input = commandInput(cmd, fields)
  if (Result.isFailure(input)) return Result.fail(input.failure)
  // Refused because a job is in progress: await its job.ended (bounded) and send it once more,
  // instead of handing the agent a Busy to poll on.
  const end = jobEnd(ctx)
  try {
    const first = await ctx.client.run(input.success)
    if (Result.isSuccess(first) || first.failure._tag !== "Busy") return first
    return (await end.ended) ? ctx.client.run(input.success) : first
  } finally {
    end.stop()
  }
}

/**
 * " Use the results_summary tool for it." for a command some tool sends; for a name that is not a
 * command, the same for its closest real command; otherwise nothing. Tool names come only from
 * what the tools declare they send, so a hint never names a tool that does not exist.
 */
export const toolHint = (
  cmd: string,
  ctx: Pick<ToolContext, "toolFor" | "appCommands">,
): string => {
  const names = commandCatalog.map((spec) => spec.name)
  const closest = closestMatches(cmd, names, 1)[0]
  const real = names.find((n) => n === cmd) ?? names.find((n) => n === closest)
  if (real !== undefined && ctx.appCommands.includes(real)) {
    return ` ${real} acts on the Loadpath app, and this session is headless: no app shows it.`
  }
  const tool = real === undefined ? undefined : ctx.toolFor(real)
  if (real === undefined || tool === undefined) return ""
  return real === cmd
    ? ` Use the ${tool} tool for it.`
    : ` Did you mean "${real}"? The ${tool} tool sends it.`
}
