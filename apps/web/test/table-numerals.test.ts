import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Mono and tabular figures belong to numeric cells only (TableCell `numeric`). A `num` class on a
// whole table, body or row sets names like "Fixed-1" in mono too.

const dir = join(import.meta.dirname, "../src/components")
const files = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith(".tsx") ? [join(d, e.name)] : [],
  )

describe("table numerals", () => {
  it("never set a whole table, body or row in number type", () => {
    const found = files(dir).flatMap((f) =>
      [
        ...readFileSync(f, "utf8").matchAll(
          /<Table(?:Body|Row|Header)?\b[^>]*className=\{?[^>]*\b(?:t?num)\b/g,
        ),
      ].map((m) => `${f.slice(dir.length + 1)}: ${m[0].slice(0, 60)}`),
    )
    expect(found).toEqual([])
  })
})
