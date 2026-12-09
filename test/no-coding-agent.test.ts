import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// Engineers use Loadpath from the app, or through an AI assistant such as Claude Desktop that
// needs no code. "Coding agent" tells them they must learn to code first, so nothing a person
// reads says it: the README and docs, the app's words, the MCP server's instructions, the skill,
// the CLI's help and the plugin manifests.

const ROOT = join(import.meta.dirname, "..")

const WORDING = /\bcoding[\s-]+(agent|assistant)s?\b/gi

/** Folders and files people read, or whose strings reach them. */
const SCANNED = [
  "docs",
  "skills",
  "examples",
  "packaging",
  ".claude-plugin",
  ".cursor-plugin",
  ...["apps", "packages"].flatMap((parent) =>
    readdirSync(join(ROOT, parent)).map((d) => join(parent, d, "src")),
  ),
]

/** Each place that may say it, and why. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  "AGENTS.md": "written to the coding agents that work on this repo, not to people using Loadpath",
  "CLAUDE.md": "points Claude Code at AGENTS.md",
  "docs/exemplars/": "research notes on other products, quoted as found",
}

const CODE = /\.(ts|tsx|js|mjs|cjs)$/
const TEXT = /\.(md|json|txt|html|ts|tsx|js|mjs|cjs)$/

const exempt = (path: string): boolean =>
  Object.keys(EXCEPTIONS).some((e) => (e.endsWith("/") ? path.startsWith(e) : path === e))

const files = (): string[] => [
  ...readdirSync(ROOT)
    .filter((n) => n.endsWith(".md"))
    .map((n) => join(ROOT, n)),
  ...SCANNED.flatMap((d) => walk(join(ROOT, d))),
]

/** Where a file says it, as `path:line: text`; code comments are left out. */
const sayings = (path: string, src: string): string[] => {
  const text = CODE.test(path) ? stripComments(src) : src
  return [...text.matchAll(WORDING)].map((m) => {
    const line = text.slice(0, m.index).split("\n").length
    return `${path}:${line}: ${m[0].replace(/\s+/g, " ")}`
  })
}

describe("no 'coding agent' where people read", () => {
  it("finds the wording, across a line break too, but not in a comment", () => {
    expect(sayings("README.md", "you or your coding agent can run it")).toHaveLength(1)
    expect(sayings("README.md", "plain words\nfor your Coding\n  Assistants")).toEqual([
      "README.md:2: Coding Assistants",
    ])
    expect(sayings("a.ts", '// a coding agent\nconst s = "an AI assistant"')).toEqual([])
    expect(sayings("a.ts", 'const s = "a coding-agent"')).toHaveLength(1)
    expect(sayings("README.md", "an AI assistant such as Claude")).toEqual([])
  })

  it("says 'AI assistant' instead", () => {
    const found = files()
      .map((f) => relative(ROOT, f))
      .filter((path) => TEXT.test(path) && !exempt(path))
      .flatMap((path) => sayings(path, readFileSync(join(ROOT, path), "utf8")))
    expect(found).toEqual([])
  })
})
