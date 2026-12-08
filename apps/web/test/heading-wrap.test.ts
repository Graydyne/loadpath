import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// Headings balance their lines (styles.css: h1-h3 `text-wrap: balance`); paragraphs wrap pretty.
// The verdict, Properties, proposal and note headings each set `text-pretty`, which overrode the
// balance and left a lone word on a heading's last line. A heading takes the base wrap.
const SRC = join(import.meta.dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : n.endsWith(".tsx") ? [p] : []
  })

export const headingWrapOverrides = (src: string): string[] =>
  [...src.matchAll(/<h[1-6]\b[^>]*\bclassName="[^"]*\btext-(?:pretty|wrap|nowrap)\b[^"]*"/g)].map(
    (m) => m[0],
  )

describe("heading wrap", () => {
  it("finds a heading that overrides the balance", () => {
    expect(headingWrapOverrides('<h2 className="text-base font-medium text-pretty">')).toHaveLength(
      1,
    )
    expect(headingWrapOverrides('<p className="text-pretty">')).toEqual([])
  })

  it("is left to the base style on every heading", () => {
    const hits = files(SRC).flatMap((f) =>
      headingWrapOverrides(readFileSync(f, "utf8")).map((h) => `${relative(SRC, f)}: ${h}`),
    )
    expect(hits, "drop text-pretty from headings; styles.css balances them").toEqual([])
  })
})
