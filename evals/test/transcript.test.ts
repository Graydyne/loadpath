import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { parseTranscript } from "../src/transcript.ts"

/* Claude Code's `--output-format stream-json --verbose`: one JSON message per line. */
const lines = (...messages: unknown[]) => messages.map((m) => JSON.stringify(m)).join("\n")

const init = { type: "system", subtype: "init", tools: ["mcp__loadpath__study_run"] }
const toolUse = (id: string, name: string, input: unknown) => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", id, name, input }] },
})
const toolResult = (id: string, text: string, isError = false) => ({
  type: "user",
  message: {
    content: [
      {
        type: "tool_result",
        tool_use_id: id,
        content: [{ type: "text", text }],
        is_error: isError,
      },
    ],
  },
})
const result = {
  type: "result",
  subtype: "success",
  result: "It holds: safety factor 5.2, quality green.",
  total_cost_usd: 0.42,
  num_turns: 6,
  usage: {
    input_tokens: 1200,
    output_tokens: 800,
    cache_creation_input_tokens: 9000,
    cache_read_input_tokens: 30000,
  },
}

describe("parseTranscript", () => {
  it("reads the answer, cost, turns, token usage and every Loadpath tool call", () => {
    const parsed = parseTranscript(
      lines(
        init,
        toolUse("a", "mcp__loadpath__geometry_import", { path: "l-bracket.step" }),
        toolResult("a", "Imported 12 faces."),
        toolUse("b", "mcp__loadpath__study_apply", { commands: [] }),
        toolResult("b", "InvalidArguments: ...\nFix: ...", true),
        result,
      ),
    )
    expect(Result.isSuccess(parsed)).toBe(true)
    if (Result.isFailure(parsed)) return
    const t = parsed.success
    expect(t.answer).toBe(result.result)
    expect(t.costUsd).toBe(0.42)
    expect(t.turns).toBe(6)
    expect(t.usage).toEqual({ input: 1200, output: 800, cacheCreation: 9000, cacheRead: 30000 })
    expect(t.toolCalls).toEqual([
      { tool: "geometry_import", isError: false, resultChars: 18 },
      { tool: "study_apply", isError: true, resultChars: "InvalidArguments: ...\nFix: ...".length },
    ])
  })

  it("counts a result sent as a plain string and ignores tools from other servers", () => {
    const parsed = parseTranscript(
      lines(
        toolUse("a", "mcp__loadpath__results_summary", {}),
        {
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: "a", content: "PASS" }] },
        },
        toolUse("b", "Bash", { command: "ls" }),
        toolResult("b", "x"),
        result,
      ),
    )
    expect(Result.isSuccess(parsed) && parsed.success.toolCalls).toEqual([
      { tool: "results_summary", isError: false, resultChars: 4 },
    ])
  })

  it("fails when the stream has no result message", () => {
    expect(Result.isFailure(parseTranscript(lines(init)))).toBe(true)
  })
})
