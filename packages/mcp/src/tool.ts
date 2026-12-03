import { basename } from "node:path"
import { pathToFileURL } from "node:url"
import {
  type Author,
  type JsonSchemaObject,
  type LoadpathError,
  type StudySnapshot,
  errorReply,
  loadpathError,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { Backend } from "./backend.ts"
import { formatError } from "./format/study.ts"
import type { Jobs } from "./jobs.ts"

export interface TextBlock {
  readonly type: "text"
  readonly text: string
}
export interface ImageBlock {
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
  readonly isError?: boolean
}

export interface ToolContext {
  readonly backend: Backend
  /** The agent, named after the MCP client (clientInfo.name). */
  readonly author: Author
  /**
   * Report progress 0..100; a no-op unless the client sent a progress token, and once the
   * client cancelled the request.
   */
  readonly progress: (pct: number, message: string) => Promise<void>
  /** Aborted when the client cancels this request: stop waiting (a run keeps going). */
  readonly signal: AbortSignal
  readonly jobs: Jobs
  /** How long a long call (run, sweep) waits before answering "still running". */
  readonly waitMs: number
}

export interface ToolAnnotations {
  readonly title: string
  readonly readOnlyHint: boolean
  readonly destructiveHint: boolean
  readonly idempotentHint: boolean
  readonly openWorldHint: false
}

export type Args = Readonly<Record<string, unknown>>

export interface ToolDef {
  readonly name: string
  readonly description: string
  readonly inputSchema: JsonSchemaObject
  readonly annotations: ToolAnnotations
  readonly run: (args: Args, ctx: ToolContext) => Promise<ToolReply>
}

/**
 * What a tool does, which decides its MCP annotations:
 * - "read": looks only (read-only, idempotent);
 * - "compute": runs the mesher and solver; only results change, never the setup (additive,
 *   idempotent);
 * - "change": edits the study locally; every edit is recorded in history and history_undo
 *   reverts it, so it is not destructive (not idempotent: each call is a new history entry);
 * - "replace": swaps out the open study or its geometry (destructive, not idempotent);
 * - "write": writes a file, overwriting one that exists (destructive, idempotent).
 * Every hint and why is recorded in tool-annotations.json, which a test holds to tools/list.
 */
export type Effect = "read" | "compute" | "change" | "replace" | "write"

export const annotations = (title: string, effect: Effect): ToolAnnotations => ({
  title,
  readOnlyHint: effect === "read",
  destructiveHint: effect === "replace" || effect === "write",
  idempotentHint: effect !== "change" && effect !== "replace",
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
export const json = (value: unknown): ToolReply => ({
  ...text(JSON.stringify(value)),
  structuredContent: isObject(value) ? value : { result: value },
})

export const failure = (error: LoadpathError, context?: string): ToolReply => ({
  content: [{ type: "text", text: formatError(error, context) }],
  isError: true,
})

/** A failure in the reply format the agent asked for; JSON is the shape `loadpath --json` prints. */
export const failureAs = (format: Format, error: LoadpathError, context?: string): ToolReply =>
  format === "json"
    ? {
        ...json({
          ok: false,
          error: errorReply(
            context === undefined ? error : { ...error, message: `${context} ${error.message}` },
          ),
        }),
        isError: true,
      }
    : failure(error, context)

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".json": "application/json",
  ".html": "text/html",
  ".png": "image/png",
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
      `"format" must be "text" or "json", got ${JSON.stringify(format)}.`,
      'Leave "format" out for text, or pass "json".',
    ),
  )
}

/** Run one command as the agent; a failed command becomes a Result failure. */
export const execute = async (
  ctx: ToolContext,
  command: Readonly<Record<string, unknown>>,
): Promise<Result.Result<unknown, LoadpathError>> => {
  const result = await ctx.backend.execute(command, ctx.author)
  return result.ok ? Result.succeed(result.value) : Result.fail(result.error)
}

export const snapshot = async (
  ctx: ToolContext,
): Promise<Result.Result<StudySnapshot, LoadpathError>> => {
  const snap = await ctx.backend.snapshot()
  return snap.ok ? Result.succeed(snap.value) : Result.fail(snap.error)
}
