import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, expectTypeOf, it } from "vitest"
import type { GlyphName } from "../src/components/icon/glyphs"
import type { LogoName } from "../src/components/icon/logos"
import type { LucideName } from "../src/components/icon/lucide"

// Every icon renders through `<Icon>` (src/components/icon), so lucide icons, Loadpath's glyphs and
// client logos share one size scale and one stroke. An import of lucide-react, a raw <svg> or a
// hand-set stroke width anywhere else is a second icon system. Drawings that are not icons (the
// brand mark, the viewport's triad, leader lines, cursor and legend arrow) are listed with why.
// This becomes an oxlint rule later; until then it is this test.

const src = fileURLToPath(new URL("../src", import.meta.url))
const ICON_MODULE = "components/icon/"

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return files(p)
    return /\.tsx?$/.test(e.name) ? [p] : []
  })

const sources = files(src)
  .map((p) => ({ file: relative(src, p), text: readFileSync(p, "utf8") }))
  .filter((f) => !f.file.startsWith(ICON_MODULE))

/** Drawings that are not icons. Each may contain raw <svg> and set its own stroke. */
const DRAWINGS: Readonly<Record<string, string>> = {
  "components/brand/Logo.tsx": "Loadpath's own brand mark, generated from @loadpath/brand.",
  "components/viewport/Triad.tsx": "Axis triad rotated with the camera every frame.",
  "components/viewport/Callouts.tsx": "Leader line from a callout to its point on the part.",
  "components/viewport/AgentCursor.tsx":
    "The agent's mouse pointer, outlined to read over the part.",
  "components/viewport/Legend.tsx": "The yield arrow pointing at its value on the colour scale.",
  "gallery/areas/lobby.tsx": "Stand-in project pictures, drawn in place of the renderer's.",
  "components/verdict/HistoryChart.tsx": "A transient run's temperatures against time.",
}

const offenders = (re: RegExp) =>
  sources.filter((f) => re.test(f.text) && !(f.file in DRAWINGS)).map((f) => f.file)

describe("icons", () => {
  it("import lucide-react only inside the icon module", () => {
    expect(sources.filter((f) => /from "lucide-react"/.test(f.text)).map((f) => f.file)).toEqual([])
  })

  it("draw no raw <svg> outside the icon module, except listed drawings", () => {
    expect(offenders(/<svg\b/)).toEqual([])
  })

  it("set no stroke width outside the icon module, except listed drawings", () => {
    expect(offenders(/\bstrokeWidth\b/)).toEqual([])
  })

  it("list only drawings that still draw", () => {
    const stale = Object.keys(DRAWINGS).filter(
      (file) => !sources.some((f) => f.file === file && /<svg\b/.test(f.text)),
    )
    expect(stale).toEqual([])
  })
})

describe("an icon name", () => {
  it("means one icon: the lucide, glyph and logo tables share no key", () => {
    expectTypeOf<Extract<LucideName, GlyphName | LogoName>>().toBeNever()
    expectTypeOf<Extract<GlyphName, LogoName>>().toBeNever()
  })
})
