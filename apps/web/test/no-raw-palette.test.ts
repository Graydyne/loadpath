import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// DESIGN.md: "Design tokens as CSS variables; never hard-code colours in components." A raw white,
// black or hex colour ignores the theme (white text on the light `--tip` chip measured 1.18:1), so
// every one outside the generated shadcn files must be listed here with its reason.
//
// DESIGN.md "Ladders, not one-off colours": components pick a rung of the ladders or a semantic
// token from styles.css. An opacity modifier (`bg-text/10`), a Tailwind palette colour
// (`bg-zinc-800`), an inline colour function or an unknown `var(--x)` is a new colour nobody
// chose, so those fail everywhere, shadcn files included.

const root = fileURLToPath(new URL("../src/components", import.meta.url))
// styles.css and the viewport colours it imports (generated from @loadpath/viewport tokens.ts).
const styles = [
  readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"),
  readFileSync(new URL("../../../packages/viewport/src/tokens.css", import.meta.url), "utf8"),
].join("\n")
const TOKENS = new Set([...styles.matchAll(/^\s*(--[a-z0-9-]+):/gm)].map((m) => m[1]))

const ONE_OFF = [
  /\b(?:bg|text|border|fill|stroke|ring|outline|divide|from|to|via|decoration|caret|shadow)-[a-z][a-z0-9-]*\/\d+\b/g,
  /\b(?:bg|text|border|fill|stroke|ring|outline|divide|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g,
  /\b(?:rgba?|hsla?|oklch|color-mix)\(/g,
  /transition-all|transition:\s*all/g,
  // Eyebrows (DESIGN.md "No eyebrows"): capitals and tracked-out small text, in any component.
  /\b(?:uppercase|tracking-wide|tracking-wider|tracking-widest)\b/g,
]

const RAW = [
  /\b(?:text|bg|border|fill|stroke|ring|outline|from|to|via)-(?:white|black)\b/g,
  /["'](?:white|black)["']/g,
  /#[0-9a-fA-F]{3,8}\b/g,
]

interface Allowed {
  readonly file: string
  readonly match: string
  readonly reason: string
}

const ALLOWED: readonly Allowed[] = [
  {
    file: "icons.tsx",
    match: "#2a5cff|#00d0ff|#5cff3a|#ffd500|#ff3b2f",
    reason: "Result-plot icons draw the rainbow contour itself, which is data, not chrome.",
  },
  {
    file: "viewport/AgentCursor.tsx",
    match: '"white"',
    reason:
      "SolidCraft's agent cursor has a white outline in both themes so it reads over any part.",
  },
]

const files = (dir: string, withUi = false): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return e.name === "ui" && !withUi ? [] : files(p, withUi)
    return /\.tsx?$/.test(e.name) ? [p] : []
  })

const hits = files(root).flatMap((path) => {
  const file = relative(root, path)
  const text = readFileSync(path, "utf8")
  return RAW.flatMap((re) => [...text.matchAll(re)].map((m) => ({ file, match: m[0] })))
})

const allows = (a: Allowed, h: { file: string; match: string }) =>
  a.file === h.file && a.match.split("|").includes(h.match)

describe("raw colours in components", () => {
  it("only appear where the allowlist explains why", () => {
    const unexplained = hits.filter((h) => !ALLOWED.some((a) => allows(a, h)))
    expect(unexplained).toEqual([])
  })

  it("has no stale allowlist entries", () => {
    const stale = ALLOWED.filter((a) => !hits.some((h) => allows(a, h)))
    expect(stale).toEqual([])
  })
})

describe("one-off colours in components (shadcn files included)", () => {
  const all = files(root, true).map((path) => ({
    file: relative(root, path),
    text: readFileSync(path, "utf8"),
  }))

  // Icons tint their own faces from currentColor, so they follow whatever ink they sit in.
  const ICON_TINT = "icons.tsx: color-mix("
  // Layout variables Base UI and shadcn set at runtime; not colours.
  const RUNTIME = new Set(["--anchor-width", "--available-height", "--gap"])

  it("never use opacity modifiers, palette colours, colour functions or transition: all", () => {
    const found = all
      .flatMap(({ file, text }) =>
        ONE_OFF.flatMap((re) => [...text.matchAll(re)].map((m) => `${file}: ${m[0]}`)),
      )
      .filter((f) => f !== ICON_TINT)
    expect(found).toEqual([])
  })

  it("only reference variables that styles.css defines", () => {
    const unknown = all.flatMap(({ file, text }) =>
      [...text.matchAll(/var\((--[a-z0-9-]+)/g)]
        .filter((m) => !TOKENS.has(m[1] ?? "") && !RUNTIME.has(m[1] ?? ""))
        .map((m) => `${file}: ${m[1]}`),
    )
    expect(unknown).toEqual([])
  })
})
