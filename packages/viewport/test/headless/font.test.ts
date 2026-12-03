import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { formatNumber } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { legendFormat, legendRange, legendTicks } from "../../src/colormap"
import { legendTitle, plotTitle, RESULT_FIELD_PRESENTATION } from "../../src/fields"
import { VIEW_NAMES, viewLabel } from "../../src/headless/camera"
import { fontSet } from "../../src/headless/font"
import fontChars from "../../src/headless/font-chars.json"

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const pkg = at("../../")
const committed = at("../../src/headless/generated/fonts.ts")

const baked = new Set([
  ...fontChars.ranges.flatMap(([lo = 0, hi = -1]) =>
    Array.from({ length: hi - lo + 1 }, (_, i) => String.fromCodePoint(lo + i)),
  ),
  ...fontChars.chars,
])

/** Characters in `texts` that no atlas has, so they would draw as "?". */
const unbaked = (texts: Iterable<string>) =>
  [...new Set([...texts].flatMap((t) => [...t]))].filter((c) => !baked.has(c))

/** Non-ASCII characters in a source file's code, comments stripped. */
const sourceChars = (file: string) => {
  const code = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
  return [...code].filter((c) => (c.codePointAt(0) ?? 0) > 0x7f).join("")
}

describe("font atlases", () => {
  it("bake every character in font-chars.json, in all six faces", () => {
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
  const python = process.env["LOADPATH_PYTHON"] || at("../../../../.tools/env/bin/python")
  if (!existsSync(python)) return undefined
  try {
    execFileSync(python, ["-c", "import PIL, fontTools"], { stdio: "ignore" })
    return python
  } catch {
    return undefined
  }
}

describe("generated/fonts.ts", () => {
  it("is what scripts/gen-font.py writes", (ctx) => {
    const python = generatorPython()
    if (python === undefined)
      return ctx.skip(
        "No Python with Pillow and fontTools: run scripts/setup-tools.sh or set LOADPATH_PYTHON.",
      )
    const dir = mkdtempSync(join(tmpdir(), "loadpath-font-"))
    try {
      const out = join(dir, "fonts.ts")
      execFileSync(python, [join(pkg, "scripts/gen-font.py"), "--out", out], { stdio: "pipe" })
      expect(
        readFileSync(committed, "utf8"),
        "generated/fonts.ts is stale: run pnpm --filter @loadpath/viewport gen:font " +
          "(a different Pillow or FreeType than the header names also changes it)",
      ).toBe(readFileSync(out, "utf8"))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
