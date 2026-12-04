import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Layout audit S1 and C2: a cold boot was a blank page for seconds, then Inter swapped in over
// system-ui and moved the title bar's right cluster 6-7px. index.html now paints the title bar on
// the canvas before any script runs, and every font stack falls back to Arial sized to Inter.
const web = join(import.meta.dirname, "..")
const html = readFileSync(join(web, "index.html"), "utf8")
const css = readFileSync(join(web, "src/styles.css"), "utf8")
const titleBar = readFileSync(join(web, "src/components/shell/TitleBar.tsx"), "utf8")

describe("the first paint", () => {
  it("is the title bar, at the title bar's height, inside #root", () => {
    expect(html).toMatch(/<div id="root">\s*<div class="boot-bar"/)
    expect(html).toMatch(/\.boot-bar\s*{[^}]*height: 44px/)
    // TitleBar's header is h-11 (44px) with px-3 (12px): the shell must match it.
    expect(titleBar).toMatch(/<header[\s\S]*?className="flex h-11 [^"]*px-3/)
    expect(html).toMatch(/\.boot-bar\s*{[^}]*padding: 0 12px/)
  })

  it("paints both themes' canvas", () => {
    expect(html).toContain("background: #0b0b0d")
    expect(html).toMatch(/html\[data-theme="light"\] body\s*{\s*background: #f6f6f7;/)
    expect(css).toContain("--canvas: #0b0b0d;")
    expect(css).toContain("--canvas: #f6f6f7;")
  })

  it("sets Inter over a metric-matched fallback, so the swap moves nothing", () => {
    expect(html).toMatch(/@font-face\s*{\s*font-family: "Inter Fallback";[^}]*size-adjust: [\d.]+%/)
    expect(css).toMatch(/--font-sans: "Inter Variable", "Inter Fallback",/)
  })
})
