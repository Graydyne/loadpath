import { Result, Schema } from "effect"

/*
 * Claude Code's `--output-format stream-json --verbose` transcript, reduced to what an eval
 * compares between tool versions: the answer, cost, turns, token usage and each Loadpath tool
 * call (which tool, whether it failed, how big its result was). Only the fields read here are
 * decoded; every other message is skipped.
 */

export interface Usage {
  readonly input: number
  readonly output: number
  readonly cacheCreation: number
  readonly cacheRead: number
}

export interface ToolCall {
  /** The Loadpath tool name without the client's `mcp__loadpath__` prefix. */
  readonly tool: string
  readonly isError: boolean
  /** Characters of text the tool returned (images not counted). */
  readonly resultChars: number
}

export interface Transcript {
  readonly answer: string
  readonly costUsd: number | null
  readonly turns: number | null
  readonly usage: Usage | null
  readonly toolCalls: readonly ToolCall[]
}

const PREFIX = "mcp__loadpath__"

const ToolUse = Schema.Struct({
  type: Schema.Literal("tool_use"),
  id: Schema.String,
  name: Schema.String,
})
const TextPart = Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) })
const ToolResult = Schema.Struct({
  type: Schema.Literal("tool_result"),
  tool_use_id: Schema.String,
  content: Schema.optionalKey(Schema.Union([Schema.String, Schema.Array(TextPart)])),
  is_error: Schema.optionalKey(Schema.Boolean),
})
const Content = Schema.Array(Schema.Unknown)
const Message = Schema.Struct({
  type: Schema.String,
  message: Schema.optionalKey(Schema.Struct({ content: Schema.optionalKey(Content) })),
})
const Final = Schema.Struct({
  type: Schema.Literal("result"),
  result: Schema.optionalKey(Schema.String),
  total_cost_usd: Schema.optionalKey(Schema.Number),
  num_turns: Schema.optionalKey(Schema.Number),
  usage: Schema.optionalKey(
    Schema.Struct({
      input_tokens: Schema.Number,
      output_tokens: Schema.Number,
      cache_creation_input_tokens: Schema.optionalKey(Schema.Number),
      cache_read_input_tokens: Schema.optionalKey(Schema.Number),
    }),
  ),
})

const decode =
  <S extends Schema.Top>(schema: S) =>
  (value: unknown): S["Type"] | null => {
    const r = Schema.decodeUnknownResult(schema as never)(value)
    return Result.isSuccess(r) ? (r.success as S["Type"]) : null
  }
const asToolUse = decode(ToolUse)
const asToolResult = decode(ToolResult)
const asMessage = decode(Message)
const asFinal = decode(Final)

const resultText = (content: (typeof ToolResult.Type)["content"]): number => {
  if (content === undefined) return 0
  if (typeof content === "string") return content.length
  return content.reduce((n, part) => n + (part.text?.length ?? 0), 0)
}

export const parseTranscript = (stream: string): Result.Result<Transcript, string> => {
  const names = new Map<string, string>()
  const calls: ToolCall[] = []
  let final: typeof Final.Type | null = null
  for (const line of stream.split("\n")) {
    if (line.trim() === "") continue
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      continue
    }
    final = asFinal(json) ?? final
    for (const part of asMessage(json)?.message?.content ?? []) {
      const use = asToolUse(part)
      if (use !== null && use.name.startsWith(PREFIX)) {
        names.set(use.id, use.name.slice(PREFIX.length))
        continue
      }
      const res = asToolResult(part)
      const tool = res === null ? undefined : names.get(res.tool_use_id)
      if (res !== null && tool !== undefined) {
        calls.push({ tool, isError: res.is_error === true, resultChars: resultText(res.content) })
      }
    }
  }
  if (final === null) return Result.fail("the transcript has no result message")
  const u = final.usage
  return Result.succeed({
    answer: final.result ?? "",
    costUsd: final.total_cost_usd ?? null,
    turns: final.num_turns ?? null,
    usage:
      u === undefined
        ? null
        : {
            input: u.input_tokens,
            output: u.output_tokens,
            cacheCreation: u.cache_creation_input_tokens ?? 0,
            cacheRead: u.cache_read_input_tokens ?? 0,
          },
    toolCalls: calls,
  })
}
