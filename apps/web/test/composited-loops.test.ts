import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { RunStages } from "@/components/ui/run-stages"

// Animations must run on the compositor: only opacity and transforms, on HTML boxes. The run row's
// loops once animated a gradient and SVG children instead, repainting 120 times a second for the
// whole run. One-shot animations that cannot be written that way are listed with why.
const COMPOSITED = new Set(["opacity", "transform", "translate", "scale", "rotate"])
const ONE_SHOTS: Record<string, string> = {
  "fade-edges": "scroll-driven, moves only while the list scrolls",
  "guide-flash": "one 900 ms background flash when the Run button's problems are shown",
  ripple: "one 600 ms ring per agent click; its border thins as it grows",
}

const unescape = (s: string) =>
  s
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")

/** Our CSS: the stylesheet and the styles our loading indicators render. */
const ours = (): string => {
  const sheet = readFileSync(join(import.meta.dirname, "../src/styles.css"), "utf8")
  const rendered = renderToStaticMarkup(createElement(RunStages, { stage: "solving" }))
  const own = [...rendered.matchAll(/<style href="loadpath[^"]*"[^>]*>([\s\S]*?)<\/style>/g)]
  const css = [sheet, ...own.map((m) => unescape(m[1] ?? ""))].join("\n")
  return css.replace(/\/\*[\s\S]*?\*\//g, "")
}

/** Each `@keyframes` with the properties it animates. */
function keyframesIn(css: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
    const start = (m.index ?? 0) + m[0].length
    let depth = 1
    let i = start
    for (; i < css.length && depth > 0; i++) {
      if (css[i] === "{") depth++
      else if (css[i] === "}") depth--
    }
    const body = css.slice(start, i - 1)
    out.set(m[1] ?? "", [...new Set([...body.matchAll(/([a-z-]+)\s*:/g)].map((p) => p[1] ?? ""))])
  }
  return out
}

/** Rules that animate loading-dev's SVG parts (`.ld-*`) with anything but `none`. */
function svgPartAnimationsIn(css: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? "").includes(".ld-") && !(m[1] ?? "").includes("@"))
    .filter((m) => /(^|[;\s])animation(-name)?\s*:\s*(?!none\b)\S/.test(m[2] ?? ""))
    .map((m) => (m[1] ?? "").trim())
}

describe("composited animation", () => {
  it("catches paint-bound keyframes and animated SVG parts", () => {
    const css =
      "@keyframes a { from { background-position: 0 0; } to { opacity: 0 } } .x .ld-arc-spin { animation: spin 1s; }"
    expect(keyframesIn(css).get("a")).toEqual(["background-position", "opacity"])
    expect(svgPartAnimationsIn(css)).toEqual([".x .ld-arc-spin"])
    expect(svgPartAnimationsIn(".x .ld-arc-spin { animation: none; }")).toEqual([])
  })

  it("animates only opacity and transforms, except the listed one-shots", () => {
    const frames = keyframesIn(ours())
    expect(frames.size).toBeGreaterThan(5)
    const paintBound = [...frames]
      .filter(([name]) => !(name in ONE_SHOTS))
      .flatMap(([name, props]) =>
        props.filter((p) => !COMPOSITED.has(p)).map((p) => `${name}: ${p}`),
      )
    expect(paintBound).toEqual([])
    // A one-shot that is gone, or became composited, leaves the list.
    for (const name of Object.keys(ONE_SHOTS)) {
      expect(frames.get(name)?.some((p) => !COMPOSITED.has(p))).toBe(true)
    }
  })

  it("never animates loading-dev's SVG parts (an HTML box moves instead)", () => {
    expect(svgPartAnimationsIn(ours())).toEqual([])
  })
})
