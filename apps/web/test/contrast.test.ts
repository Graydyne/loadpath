import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// Guards the token pairs that carry text (WCAG 2.2 1.4.3, 4.5:1) in both themes, so a palette
// edit that makes captions, counts or filled-button labels unreadable fails CI.

// styles.css and the viewport colours it imports (generated from @loadpath/viewport tokens.ts).
const sheets = [
  readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"),
  readFileSync(new URL("../../../packages/viewport/src/tokens.css", import.meta.url), "utf8"),
]

type Rgba = readonly [number, number, number, number]

const block = (selector: string): Map<string, string> =>
  new Map(
    sheets.flatMap((css) => {
      const start = css.indexOf(`${selector} {`)
      if (start < 0) throw new Error(`no ${selector} block`)
      const body = css.slice(start, css.indexOf("\n}", start))
      return [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(
        (m) => [m[1] ?? "", m[2] ?? ""] as const,
      )
    }),
  )

const parse = (value: string): Rgba => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value.trim())
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] ? Number(rgb[4]) : 1]
  throw new Error(`unparsed colour ${value}`)
}

const over = (top: Rgba, under: Rgba): Rgba => {
  const a = top[3]
  return [0, 1, 2]
    .map((i) => (top[i] ?? 0) * a + (under[i] ?? 0) * (1 - a))
    .concat(1) as unknown as Rgba
}

const luminance = (c: Rgba): number => {
  const [r, g, b] = [c[0], c[1], c[2]].map((v) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

const contrast = (fg: Rgba, bg: Rgba): number => {
  const [hi, lo] = [luminance(fg), luminance(bg)].toSorted((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

/** [text token, surface token]. A surface with alpha is composited over the panel first. */
const TEXT_PAIRS: readonly (readonly [string, string])[] = [
  ["text", "panel"],
  ["text", "raised"],
  ["text-dim", "panel"],
  ["text-dim", "raised"],
  ["text-faint", "panel"],
  ["text-faint", "raised"],
  ["text-faint", "popover-solid"],
  ["text-faint", "field"],
  ["text-faint", "selected"],
  ["text-dim", "app"],
  ["brand", "panel"],
  ["brand", "raised"],
  ["brand-ink", "panel"],
  ["brand-ink", "brand-soft"],
  // The one filled primary (Run, OK) is neutral Graphite; its label and shortcut chip.
  ["on-primary", "primary-fill"],
  ["on-primary", "primary-fill-hover"],
  ["on-primary", "primary-inset"],
  ["agent-ink", "panel"],
  ["agent-ink", "agent-soft"],
  ["pass", "pass-soft"],
  ["fail", "fail-soft"],
  ["warn", "panel"],
  ["warn", "raised"],
  ["warn", "warn-soft"],
  ["fail", "panel"],
  ["on-agent", "agent"],
  ["tip-ink", "tip"],
  ["tip-dim", "tip"],
]

describe.each(['[data-theme="dark"]', '[data-theme="light"]'])("text contrast in %s", (sel) => {
  const tokens = block(sel)
  // Role tokens point at a ladder rung (`--panel: var(--surface-2)`); follow them.
  const color = (name: string): Rgba => {
    const v = tokens.get(name)
    if (!v) throw new Error(`--${name} missing from ${sel}`)
    const ref = /^var\(--([\w-]+)\)$/.exec(v.trim())
    return ref?.[1] ? color(ref[1]) : parse(v)
  }
  const panel = color("panel")

  it.each(TEXT_PAIRS)("--%s on --%s meets 4.5:1", (fg, bg) => {
    const ratio = contrast(over(color(fg), panel), over(color(bg), panel))
    expect(ratio, `${fg} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
  })

  it("keeps the text > dim > faint hierarchy", () => {
    const [text, dim, faint] = ["text", "text-dim", "text-faint"].map((n) =>
      contrast(color(n), panel),
    )
    expect(text).toBeGreaterThan(dim ?? Infinity)
    expect(dim).toBeGreaterThan(faint ?? Infinity)
  })
})

// DESIGN.md "Ladders, not one-off colours": each theme defines one canvas, four surfaces, three
// hairlines and four inks, and the chrome roles only pick a rung, so no stray grey creeps in.
const LADDER = [
  "canvas",
  ...[1, 2, 3, 4].map((n) => `surface-${n}`),
  ...[1, 2, 3].map((n) => `hairline-${n}`),
  ...[1, 2, 3, 4].map((n) => `ink-${n}`),
]
/** The alpha state ramp: hover, press and selected over whatever rung is underneath. */
const RAMP = ["ramp-hover", "ramp-press", "ramp-selected"]
const ROLES = [
  "app",
  "field",
  "panel",
  "overlay",
  "popover-solid",
  "control",
  "raised",
  "line",
  "line-strong",
  "line-focus",
  "text",
  "icon",
  "text-dim",
  "text-faint",
]

describe.each(['[data-theme="dark"]', '[data-theme="light"]'])("ladders in %s", (sel) => {
  const tokens = block(sel)
  it("defines every rung as a plain colour", () => {
    for (const rung of LADDER) expect(tokens.get(rung), rung).toMatch(/^#[0-9a-f]{6}$/i)
  })
  it.each(["hover", "press", "selected"])("--%s comes from the state ramp in dark", (role) => {
    const rung = /^var\(--([\w-]+)\)$/.exec(tokens.get(role) ?? "")?.[1]
    if (sel.includes("dark")) expect(RAMP).toContain(rung)
    else expect([...RAMP, ...LADDER]).toContain(rung)
  })
  it.each(ROLES)("--%s picks a rung", (role) => {
    const v = tokens.get(role) ?? ""
    const rung = /^var\(--([\w-]+)\)$/.exec(v)?.[1]
    expect(LADDER, `--${role}: ${v}`).toContain(rung)
  })
})

// Dark depth is a white ring and highlight, never a black drop (DESIGN.md, Clerk, opencode).
describe("dark elevation", () => {
  const tokens = block('[data-theme="dark"]')
  it.each(["shadow-float", "shadow-pop", "shadow-selected"])(
    "--%s casts no drop shadow",
    (name) => {
      const v = tokens.get(name) ?? ""
      expect(v).not.toMatch(/rgb\(0 0 0/)
      // Every layer is a ring (no blur) or a sub-pixel highlight.
      for (const layer of v.split(/,(?![^(]*\))/))
        expect(layer.trim(), name).toMatch(/^0 (?:-?0\.5px|0) 0(?: 0\.5px)? /)
    },
  )
})
