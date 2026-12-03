import { inflateSync } from "node:zlib"
import {
  MONO_12,
  MONO_24,
  SANS_13,
  SANS_26,
  SANS_SEMIBOLD_15,
  SANS_SEMIBOLD_30,
} from "./generated/fonts"
import type { Rgb8, RgbImage } from "./image"

/** One baked atlas, as scripts/gen-font.py writes it into generated/fonts.ts. */
export interface FontData {
  readonly size: number
  readonly ascent: number
  readonly descent: number
  readonly atlasWidth: number
  readonly atlasHeight: number
  /** [codepoint, x, y, w, h, bearingX, top (relative to baseline, negative is up), advance] */
  readonly glyphs: readonly (readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ])[]
  /** Base64 of zlib-deflated 8-bit coverage, atlasWidth × atlasHeight. */
  readonly atlas: string
}

interface Glyph {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly left: number
  readonly top: number
  readonly advance: number
}

/** A decoded bitmap font: coverage atlas plus glyph metrics. Build with `loadFont`. */
export interface Font {
  readonly size: number
  readonly ascent: number
  readonly descent: number
  readonly atlas: Uint8Array
  readonly atlasWidth: number
  readonly glyphs: ReadonlyMap<number, Glyph>
}

const cache = new Map<FontData, Font>()

function loadFont(data: FontData): Font {
  const hit = cache.get(data)
  if (hit) return hit
  const atlas = new Uint8Array(inflateSync(Buffer.from(data.atlas, "base64")))
  const glyphs = new Map<number, Glyph>()
  for (const [cp, x, y, w, h, left, top, advance] of data.glyphs)
    glyphs.set(cp, { x, y, w, h, left, top, advance })
  const font: Font = {
    size: data.size,
    ascent: data.ascent,
    descent: data.descent,
    atlas,
    atlasWidth: data.atlasWidth,
    glyphs,
  }
  cache.set(data, font)
  return font
}

/** The three faces the overlays use, at 1× or 2× pixel density. */
export interface FontSet {
  readonly sans: Font
  readonly semibold: Font
  readonly mono: Font
}

export const fontSet = (density: 1 | 2): FontSet =>
  density === 2
    ? { sans: loadFont(SANS_26), semibold: loadFont(SANS_SEMIBOLD_30), mono: loadFont(MONO_24) }
    : { sans: loadFont(SANS_13), semibold: loadFont(SANS_SEMIBOLD_15), mono: loadFont(MONO_12) }

const QUESTION_MARK = 63

/** A character outside font-chars.json draws as "?"; test/headless/font.test.ts keeps that rare. */
function glyphsOf(font: Font, text: string): Glyph[] {
  const out: Glyph[] = []
  for (const ch of text) {
    const g = font.glyphs.get(ch.codePointAt(0) ?? QUESTION_MARK) ?? font.glyphs.get(QUESTION_MARK)
    if (g) out.push(g)
  }
  return out
}

export function measureText(font: Font, text: string): number {
  return glyphsOf(font, text).reduce((w, g) => w + g.advance, 0)
}

/** Draw `text` with its baseline at y. Returns the x after the last glyph. */
export function drawText(
  img: RgbImage,
  font: Font,
  text: string,
  x: number,
  y: number,
  c: Rgb8,
  alpha = 1,
): number {
  let pen = Math.round(x)
  const base = Math.round(y)
  for (const g of glyphsOf(font, text)) {
    const ox = pen + g.left
    const oy = base + g.top
    for (let j = 0; j < g.h; j++) {
      const row = (g.y + j) * font.atlasWidth + g.x
      for (let i = 0; i < g.w; i++) {
        const cov = font.atlas[row + i] ?? 0
        if (cov) img.blend(ox + i, oy + j, c, (cov / 255) * alpha)
      }
    }
    pen += g.advance
  }
  return pen
}
