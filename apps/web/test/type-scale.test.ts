import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// DESIGN.md: one type scale, 11/12/13/15/20 (text-caption, xs, sm, base, lg). The old UI drifted to
// eleven sizes through one-off `text-[12.5px]` classes and hand-tuned tracking. Components outside
// the generated shadcn files use the scale's names only.

const root = fileURLToPath(new URL("../src/components", import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return e.name === "ui" ? [] : files(p)
    return /\.tsx?$/.test(e.name) ? [p] : []
  })

const OFF_SCALE = [
  /\btext-\[\d+(?:\.\d+)?(?:px|rem|em)\]/g,
  /\btext-(?:2xl|3xl|4xl|5xl|xl)\b/g,
  /\btracking-[\w[\]\-.]+/g,
]

describe("type scale", () => {
  it("components use only the scale's sizes and default tracking", () => {
    const hits = files(root).flatMap((f) => {
      const text = readFileSync(f, "utf8")
      return OFF_SCALE.flatMap((re) =>
        [...text.matchAll(re)].map((m) => `${relative(root, f)}: ${m[0]}`),
      )
    })
    expect(hits).toEqual([])
  })
})
