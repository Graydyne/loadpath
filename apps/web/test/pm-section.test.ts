import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// shadcn's FieldLegend sets its size with `data-[variant=legend]:text-base`. A plain `text-[…]`
// override loses to that attribute selector, so PropertiesPanel section headings once rendered
// 16px over a 14px title. Any FieldLegend override, anywhere, uses the same variant prefix.
const SRC = join(__dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : n.endsWith(".tsx") ? [p] : []
  })

export const badLegendOverrides = (src: string): string[] =>
  [...src.matchAll(/<FieldLegend[^>]*className="([^"]*)"/g)]
    .map((m) => m[1] ?? "")
    .filter((cls) => !/data-\[variant=legend\]:text-/.test(cls) || /(^|\s)text-\[/.test(cls))

describe("FieldLegend size overrides", () => {
  it("are caught at the wrong specificity", () => {
    expect(badLegendOverrides('<FieldLegend className="text-[12.5px]">')).toHaveLength(1)
    expect(
      badLegendOverrides('<FieldLegend className="data-[variant=legend]:text-[12.5px]">'),
    ).toHaveLength(0)
  })

  it("use the variant's specificity everywhere", () => {
    const hits = files(SRC)
      .filter((f) => !f.includes("/components/ui/"))
      .flatMap((f) => badLegendOverrides(readFileSync(f, "utf8")).map((c) => `${f}: ${c}`))
    expect(hits).toEqual([])
  })
})
