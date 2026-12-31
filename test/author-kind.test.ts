import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// Every rule about who may do something was written as `author.kind === "agent"`, so whoever called
// themselves anything else passed: an agent with a shell, signing as a person, approved its own
// work. Rules ask `isPerson(author)` instead, which refuses every kind there is or will be but one.
// Only the web app and the reports may tell an agent from a script, to draw them differently.

const ROOT = join(import.meta.dirname, "..")
const RULES = [
  "apps/cli/src",
  "apps/desktop/src",
  "apps/server/src",
  "packages/contracts/src",
  "packages/mcp/src",
  "packages/session-core/src",
  "packages/study/src",
]

export const agentRules = (file: string, src: string): string[] =>
  [...stripComments(src).matchAll(/\bkind\s*[!=]==?\s*["'`]agent["'`]/g)].map(
    (m) => `${file}: ${m[0]}`,
  )

describe("rules about authors", () => {
  it("finds one that asks for an agent", () => {
    expect(agentRules("a.ts", 'if (author.kind === "agent") refuse()')).toHaveLength(1)
    expect(agentRules("a.ts", 'if (h.author.kind !== "agent") allow()')).toHaveLength(1)
    expect(agentRules("a.ts", '// kind === "agent"\nif (!isPerson(author)) refuse()')).toEqual([])
  })

  it("ask whether it is a person, everywhere a command is allowed or refused", () => {
    const files = RULES.flatMap((dir) => walk(join(ROOT, dir))).filter((f) => /\.tsx?$/.test(f))
    expect(files.length).toBeGreaterThan(200)
    expect(
      files.flatMap((f) => agentRules(relative(ROOT, f), readFileSync(f, "utf8"))),
      "Ask isPerson(author) from @loadpath/contracts.",
    ).toEqual([])
  })
})
