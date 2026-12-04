import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// The evals and scripts drive Loadpath with agents they do not start: a Claude Code subagent or
// another CLI connects from outside (evals/src/external.ts, scripts/demo-agent.ts). Nothing here
// starts `claude -p`, calls a model API or reads an API key, so running an eval or a demo never
// spends model calls behind the user's back. Comments may name what is banned; code may not.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx|js|mjs|cjs)$/
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|sh|py|md)$/

/** What starts a model: Claude Code in print mode, an API key, an API host or SDK. */
const BANNED: readonly (readonly [string, RegExp])[] = [
  ["claude -p", /\bclaude\s+(-p|--print)\b/],
  ["claude spawned in print mode", /["'`]claude["'`]\s*,\s*\[\s*["'`](-p|--print)["'`]/],
  ["an Anthropic API key", /ANTHROPIC_API_KEY|CLAUDE_API_KEY/],
  ["the Anthropic API", /api\.anthropic\.com|@anthropic-ai\/sdk/],
  ["the OpenAI API", /api\.openai\.com|OPENAI_API_KEY|from\s+["']openai["']/],
]

const modelUses = (file: string, src: string): string[] => {
  const code = CODE.test(file) ? stripComments(src) : src
  return BANNED.flatMap(([what, re]) => (re.test(code) ? [`${file}: ${what}`] : []))
}

describe("no model calls in evals and scripts", () => {
  it("finds each banned use, and not one named in a comment", () => {
    expect(modelUses("a.ts", 'spawn("claude", ["-p", prompt])')).toEqual([
      "a.ts: claude spawned in print mode",
    ])
    expect(modelUses("a.sh", "claude -p 'do it'")).toEqual(["a.sh: claude -p"])
    expect(modelUses("a.ts", "process.env.ANTHROPIC_API_KEY")).toEqual([
      "a.ts: an Anthropic API key",
    ])
    expect(modelUses("a.ts", 'import Anthropic from "@anthropic-ai/sdk"')).toEqual([
      "a.ts: the Anthropic API",
    ])
    expect(modelUses("a.ts", "// never run claude -p here")).toEqual([])
    expect(modelUses("a.ts", 'const name = "claude-code"')).toEqual([])
  })

  it("is clean in evals/ and scripts/", () => {
    const files = ["evals", "scripts"]
      .flatMap((dir) => walk(join(ROOT, dir)))
      .filter((f) => TEXT.test(f))
    expect(files.length).toBeGreaterThan(10)
    expect(files.flatMap((f) => modelUses(relative(ROOT, f), readFileSync(f, "utf8")))).toEqual([])
  })
})
