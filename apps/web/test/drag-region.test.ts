import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The desktop window has no native title bar: the page's bar drags the window. One CSS rule in
// styles.css makes `[data-drag-region]` draggable and every control inside it clickable. These
// checks keep that the only path, so a new button can never silently stop working.

const src = fileURLToPath(new URL("../src", import.meta.url))
const styles = readFileSync(join(src, "styles.css"), "utf8")
const titleBar = readFileSync(join(src, "components/shell/TitleBar.tsx"), "utf8")

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? files(p) : /\.(tsx?|css)$/.test(e.name) ? [p] : []
  })

describe("window drag regions", () => {
  it("are set only by the [data-drag-region] rule in styles.css", () => {
    const raw = files(src)
      .filter((p) => !p.endsWith("styles.css"))
      .filter((p) => /app-region|appRegion/.test(readFileSync(p, "utf8")))
      .map((p) => relative(src, p))
    expect(raw).toEqual([])
  })

  it("let every kind of control inside a drag region take clicks", () => {
    const noDrag = /\[data-drag-region\]\s*:is\(([^)]*)\)[^{]*\{\s*app-region: no-drag/.exec(styles)
    expect(noDrag, "no-drag rule").not.toBeNull()
    for (const sel of [
      "button",
      "a",
      "input",
      '[role="button"]',
      '[role="menuitem"]',
      '[role="combobox"]',
    ])
      expect(noDrag?.[1]).toContain(sel)
  })

  it("covers the title bar, whose handlers sit only on components or buttons", () => {
    expect(titleBar).toMatch(/<header\s+data-drag-region/)
    // A bare <div onClick> or <span onClick> would be draggable and swallow the click.
    expect(titleBar).not.toMatch(
      /<(?:div|span|p|img|svg)\b[^>]*\bon(?:Click|PointerDown|MouseDown)=/,
    )
  })
})
