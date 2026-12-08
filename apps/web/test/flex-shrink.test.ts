import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// The study tree had `shrink-[0.02]` so the legend below it would give way first. Once the
// legend reached its floor the tree was the only item still shrinking, and CSS flexbox then hands
// out only (sum of shrink factors) of the overflow: 2%. At the desktop window's minimum the left
// column ran 482px past its end, the tree under the view bar and the legend off the window
// (gallery stress-workspace-solved-min, DOM rule `panels-fit`). Rank panels with factors of 1
// or more (shrink and shrink-[400]), never a fraction.
const SRC = join(__dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []
  })

export const fractionalShrinksIn = (src: string): string[] =>
  [...src.matchAll(/\bshrink-\[0?\.\d+\]|flexShrink:\s*0?\.\d+|flex-\[\d+_0?\.\d+/g)].map(
    (m) => m[0],
  )

describe("flex-shrink", () => {
  it("fractions are caught when written", () => {
    expect(fractionalShrinksIn('className="flex shrink-[0.02] flex-col"')).toEqual([
      "shrink-[0.02]",
    ])
    expect(fractionalShrinksIn("style={{ flexShrink: 0.5 }}")).toEqual(["flexShrink: 0.5"])
    expect(fractionalShrinksIn('className="flex-[1_0.5_auto]"')).toEqual(["flex-[1_0.5"])
    expect(fractionalShrinksIn('className="shrink-0 shrink-[400] shrink"')).toEqual([])
  })

  it("is never a fraction, so the last panel still shrinking absorbs all of the overflow", () => {
    const hits = files(SRC).flatMap((f) =>
      fractionalShrinksIn(readFileSync(f, "utf8")).map((h) => `${f}: ${h}`),
    )
    expect(hits).toEqual([])
  })
})
