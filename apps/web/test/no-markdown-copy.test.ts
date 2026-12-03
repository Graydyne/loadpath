import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// UI copy is rendered as plain text, so Markdown code ticks show up literally on screen
// ("through `loadpath mcp`"). Commands and paths in copy go in a <code> element instead.

const src = fileURLToPath(new URL("../src/components", import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : []
  })

/** Code with comments removed, so a doc comment may still quote `code`. */
const stripComments = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

const TICKS = [
  /\\`/, // an escaped tick inside a template literal
  /"[^"\n]*`[^`"${}\n]+`[^"\n]*"/, // a ticked word inside a double-quoted string
  />[^<>{}\n]*`[^`${}\n]+`[^<>{}\n]*</, // a ticked word in JSX text on one line
  /^\s*[A-Za-z][^<>{}=`\n]*`[^`${}\n]+`[^<>{}=`\n]*$/m, // a ticked word in wrapped JSX text
]

describe("UI copy", () => {
  it("never shows Markdown code ticks", () => {
    const offenders = files(src)
      .filter((p) => !p.includes("/ui/"))
      .filter((p) => TICKS.some((re) => re.test(stripComments(readFileSync(p, "utf8")))))
      .map((p) => relative(src, p))
    expect(offenders).toEqual([])
  })
})
