import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/*
 * Every transition takes its time and curve from the motion tokens in styles.css (DESIGN.md
 * "Motion"): a motion utility (popover-motion, dialog-motion, disclosure-motion, chevron-motion,
 * press-motion, panel-enter), `duration-(--duration-*)`, a named `ease-*` and a named `animate-*`.
 * Screens used to pick their own (150ms here, 200ms and a hand-written curve there, tw-animate
 * keyframes on the palette), so the same kind of thing moved differently in each place and a
 * restarting keyframe could not turn around mid-close.
 */
const SRC = join(import.meta.dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []
  })

/** Files allowed a motion class the rule rejects, each with the reason. */
const ALLOWED: Record<string, string> = {}

/** A class without its variants (`data-[a=b]:hover:x` is `x`); brackets may hold colons. */
const base = (cls: string): string => {
  let depth = 0
  let cut = 0
  for (let i = 0; i < cls.length; i++) {
    const ch = cls[i]
    if (ch === "[" || ch === "(") depth++
    else if (ch === "]" || ch === ")") depth--
    else if (ch === ":" && depth === 0) cut = i + 1
  }
  return cls.slice(cut).replace(/^!|!$/g, "")
}

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^duration-(?!\(--duration-[a-z-]+\)$)[\d[(]/, "a duration token: duration-(--duration-*)"],
  [
    /^delay-[\d[(]/,
    "no delay: motion starts with the action (tooltip delays live in TooltipProvider)",
  ],
  [/^ease-(?!(out|in-out|linear)$)/, "ease-out, ease-in-out or a bare transition's ease"],
  [/^animate-\[/, "a named animation: add --animate-* to styles.css"],
  [
    /^(animate-(in|out)|(fade|zoom|spin)-(in|out)(-.*)?|slide-(in|out)-.*)$/,
    "a transition on data-starting-style / data-ending-style (a motion utility), not tw-animate keyframes",
  ],
]

/** Motion classes in a source file that do not come from a token, with what to use instead. */
export const offTokenIn = (src: string): string[] =>
  [...src.matchAll(/"([^"]*)"|`([^`]*)`|'([^']*)'/g)].flatMap((m) => {
    const text = m[1] ?? m[2] ?? m[3] ?? ""
    // CSS written as a string ("animation: x 1s") is not a class list.
    if (/[;{]/.test(text)) return []
    return text.split(/\s+/).flatMap((cls) => {
      const rule = RULES.find(([re]) => re.test(base(cls)))
      return rule ? [`${cls} (use ${rule[1]})`] : []
    })
  })

/** The body of one `@utility name { ... }` block in styles.css. */
const utility = (css: string, name: string): string => {
  const start = css.indexOf(`@utility ${name} {`)
  let depth = 0
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++
    else if (css[i] === "}" && --depth === 0) return css.slice(start, i)
  }
  return ""
}

describe("motion tokens", () => {
  it("tell a token from a value picked on the spot", () => {
    expect(offTokenIn('"transition-opacity duration-150 ease-out"')).toEqual([
      "duration-150 (use a duration token: duration-(--duration-*))",
    ])
    expect(offTokenIn('"data-[a=b]:ease-[cubic-bezier(0.33,1,0.68,1)]"')).toHaveLength(1)
    expect(offTokenIn('"ease-in"')).toHaveLength(1)
    expect(offTokenIn('"animate-[ripple_600ms_ease-out]"')).toHaveLength(1)
    expect(offTokenIn('"data-open:animate-in data-open:zoom-in-95"')).toHaveLength(2)
    expect(offTokenIn('"delay-150"')).toHaveLength(1)
    expect(
      offTokenIn(
        '"transition-[opacity] duration-(--duration-fade) ease-out data-[x=y]:duration-(--duration-move) animate-ripple popover-motion"',
      ),
    ).toEqual([])
    // Words that only look like classes, in prose and props, are left alone.
    expect(offTokenIn('"a duration-free fade, ease-in-out"')).toEqual([])
  })

  it("are the only times and curves in the app", () => {
    const hits = files(SRC).flatMap((f) => {
      const rel = f.slice(SRC.length + 1)
      if (rel in ALLOWED) return []
      return offTokenIn(readFileSync(f, "utf8")).map((h) => `${rel}: ${h}`)
    })
    expect(hits).toEqual([])
  })

  it("are all defined in styles.css", () => {
    const css = readFileSync(join(SRC, "styles.css"), "utf8")
    const defined = new Set([...css.matchAll(/(--duration-[a-z-]+):/g)].map((m) => m[1]))
    const used = files(SRC).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/duration-\((--duration-[a-z-]+)\)/g)].map((m) => m[1]),
    )
    expect(used.filter((u) => !defined.has(u))).toEqual([])
  })

  it("set every transition in styles.css through a token", () => {
    const css = readFileSync(join(SRC, "styles.css"), "utf8")
    // A literal time in a transition declaration, not inside a var() token. 0ms is no motion.
    const literal = [...css.matchAll(/^\s*transition(-duration)?:([^;]*);/gm)]
      .map((m) => m[0].trim())
      .filter((d) => /(?<![\w.-])(?!0m?s\b)\d*\.?\d+m?s\b/.test(d.replace(/var\([^)]*\)/g, "")))
    expect(literal).toEqual([])
  })

  it("give keyboard-opened popups no motion, and keep reduced motion to fades", () => {
    const css = readFileSync(join(SRC, "styles.css"), "utf8")
    for (const name of ["popover-motion", "dialog-motion", "fade-motion"])
      expect(utility(css, name), name).toMatch(/&\[data-instant\] \{\s*transition-duration: 0ms;/)
    for (const name of ["popover-motion", "dialog-motion", "disclosure-motion", "chevron-motion"])
      expect(utility(css, name), name).toContain("prefers-reduced-motion: reduce")
  })
})
