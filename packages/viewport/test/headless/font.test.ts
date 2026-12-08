import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { tempDir } from "@loadpath/temp/testing"
import { formatNumber } from "@loadpath/contracts"
import { checkoutOf } from "../../../../packaging/src/checkout.ts"
import { describe, expect, it } from "vitest"
import { legendFormat, legendRange, legendTicks } from "../../src/colormap"
import { legendTitle, plotTitle, RESULT_FIELD_PRESENTATION } from "../../src/fields"
import { VIEW_NAMES, viewLabel } from "../../src/headless/camera"
import { fontSet } from "../../src/headless/font"
import fontChars from "../../src/headless/font-chars.json"

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const pkg = at("../../")
const committed = at("../../src/headless/generated/")

const baked = new Set([
  ...fontChars.ranges.flatMap(([lo = 0, hi = -1]) =>
    Array.from({ length: hi - lo + 1 }, (_, i) => String.fromCodePoint(lo + i)),
  ),
  ...Array.from(fontChars.chars),
])

/** Characters in `texts` that no atlas has, so they would draw as "?". */
const unbaked = (texts: Iterable<string>) =>
  [...new Set([...texts].flatMap((t) => Array.from(t)))].filter((c) => !baked.has(c))

/** Non-ASCII characters in a source file's code, comments stripped. */
const sourceChars = (file: string) => {
  const code = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
  return Array.from(code)
    .filter((c) => (c.codePointAt(0) ?? 0) > 0x7f)
    .join("")
}

describe("the renderer's faces", () => {
  // Renders once drew legend ticks and callouts in Geist Mono while the title was Geist: the app
  // draws every number in its own face with tabular figures (font-variant-numeric), so must PNGs.
  it("draw numbers in the app's face, with every digit the same width", () => {
    for (const density of [1, 2] as const) {
      const fonts = fontSet(density)
      expect(Object.keys(fonts).toSorted()).toEqual(["numbers", "sans", "semibold"])
      expect(fonts.numbers.atlas).toBe(fonts.sans.atlas)
      const widths = new Set(
        Array.from("0123456789").map(
          (d) => fonts.numbers.glyphs.get(d.codePointAt(0) ?? 0)?.advance,
        ),
      )
      expect(widths.size).toBe(1)
      // Letters keep the app face's own widths: only figures are tabular.
      expect(fonts.numbers.glyphs.get(77)).toEqual(fonts.sans.glyphs.get(77))
    }
  })

  it("include no monospace face anywhere in the renderer", () => {
    const headless = at("../../src/headless/")
    for (const file of readdirSync(headless).filter((f) => f.endsWith(".ts")))
      expect(readFileSync(join(headless, file), "utf8"), file).not.toMatch(
        /\bmono\b|MONO_|GeistMono/i,
      )
    const generated = readFileSync(join(committed, "fonts.ts"), "utf8")
    expect(generated).not.toMatch(/MONO_/)
  })
})

describe("font atlases", () => {
  it("bake every character in font-chars.json, in every face", () => {
    for (const density of [1, 2] as const)
      for (const [face, font] of Object.entries(fontSet(density))) {
        const missing = [...baked].filter((c) => !font.glyphs.has(c.codePointAt(0) ?? -1))
        expect(missing, `${face} at ${density}×`).toEqual([])
      }
  })

  it("cover the formatters' output", () => {
    const values = [0, 1, -1, 274.1, -51.03, 26001, 0.0886, 1.25e6, -3.12e-5, 7e-9, NaN, Infinity]
    const ranges = [
      [0, 274.1],
      [-120, 80],
      [100, 100.001],
      [-0.0002, 0.0001],
      [-5e7, 3e7],
      [0, 0],
    ] as const
    const texts = [
      ...values.map((v) => formatNumber(v)),
      ...ranges.flatMap(([lo, hi]) => {
        const range = legendRange(lo, hi)
        const format = legendFormat(range)
        return [...legendTicks(range), NaN].map(format)
      }),
    ]
    expect(unbaked(texts)).toEqual([])
  })

  it("cover the titles, legend headings and view labels", () => {
    const fields = Object.keys(
      RESULT_FIELD_PRESENTATION,
    ) as (keyof typeof RESULT_FIELD_PRESENTATION)[]
    const texts = [
      ...fields.flatMap((f) => [legendTitle(f), plotTitle("Bracket static", f)]),
      ...VIEW_NAMES.map(viewLabel),
    ]
    expect(unbaked(texts)).toEqual([])
  })

  it("cover every non-ASCII character the renderer's text sources write", () => {
    // Legend notes, callouts and captions are template strings in these files; a new symbol in
    // one of them must be added to font-chars.json, not left to draw as "?".
    const headless = at("../../src/headless/")
    const files = [
      at("../../src/plot.ts"),
      at("../../src/fields.ts"),
      at("../../src/colormap.ts"),
      at("../../../contracts/src/format.ts"),
      ...readdirSync(headless)
        .filter((f) => f.endsWith(".ts"))
        .map((f) => join(headless, f)),
    ]
    for (const file of files) expect(unbaked([sourceChars(file)]), file).toEqual([])
    expect(unbaked(["−", "·", "≥", "°"])).toEqual([])
  })
})

/** The Python with Pillow and fontTools: LOADPATH_PYTHON, else the repo's .tools/env. */
function generatorPython(): string | undefined {
  const tools = checkoutOf(at("../../../..")).tools
  const python = process.env["LOADPATH_PYTHON"] || join(tools, "env", "bin", "python")
  if (!existsSync(python)) return undefined
  try {
    execFileSync(python, ["-c", "import PIL, fontTools"], { stdio: "ignore" })
    return python
  } catch {
    return undefined
  }
}

describe("src/headless/generated", () => {
  it("is what scripts/gen-font.py writes from the committed Geist font", (ctx) => {
    const python = generatorPython()
    if (python === undefined)
      return ctx.skip(
        "No Python with Pillow and fontTools: run scripts/setup-tools.sh or set LOADPATH_PYTHON.",
      )
    const dir = tempDir("loadpath-font-")
    try {
      execFileSync(python, [join(pkg, "scripts/gen-font.py"), "--out-dir", dir], { stdio: "pipe" })
      const files = readdirSync(dir).toSorted()
      expect(readdirSync(committed).toSorted(), "files in src/headless/generated").toEqual(files)
      for (const file of files)
        expect(
          readFileSync(join(committed, file), "utf8"),
          `generated/${file} is stale: run bun run --cwd packages/viewport gen:font ` +
            "(a different Pillow or FreeType than the header names also changes it)",
        ).toBe(readFileSync(join(dir, file), "utf8"))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
