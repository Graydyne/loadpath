import { readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Logo } from "../src/components/brand/Logo"
import { AGENT_PATH, ENGINEER_PATH } from "@loadpath/brand"

const render = (variant: "mark" | "wordmark", tone: "color" | "mono", decorative = false) =>
  renderToStaticMarkup(
    createElement(
      Logo,
      variant === "mark" ? { variant, tone, decorative } : { variant: "wordmark", tone },
    ),
  )

const fills = (html: string) => [...html.matchAll(/fill="([^"]+)"/g)].map((m) => m[1])

const brand = (name: string) =>
  readFileSync(new URL(`../public/brand/${name}`, import.meta.url), "utf8")

const luminance = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const s = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

describe("Logo", () => {
  it("draws both brackets in both variants", () => {
    for (const variant of ["mark", "wordmark"] as const) {
      const html = render(variant, "color")
      expect(html).toContain(`d="${ENGINEER_PATH}"`)
      expect(html).toContain(`d="${AGENT_PATH}"`)
    }
  })

  it("names itself once: the mark as an image, the wordmark as text", () => {
    expect(render("mark", "color")).toContain('aria-label="Loadpath"')
    const word = render("wordmark", "color")
    expect(word).toContain('aria-hidden="true"')
    expect(word.replace(/<[^>]+>/g, "")).toBe("Loadpath")
  })

  it("hides a decorative mark from screen readers, so a visible name beside it is read once", () => {
    const html = render("mark", "color", true)
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain("role=")
    expect(html).not.toContain("aria-label")
  })

  it("paints the agent bracket with the --agent token in colour", () => {
    expect(fills(render("mark", "color"))).toEqual(["currentColor", "var(--agent)"])
  })

  it("uses only currentColor in mono", () => {
    for (const variant of ["mark", "wordmark"] as const) {
      expect(fills(render(variant, "mono"))).toEqual(["currentColor", "currentColor"])
    }
  })
})

// The static files in public/brand are written by packaging/brand/generate.ts from @loadpath/brand.
// If the geometry changes without regenerating, the favicon and the app drift apart.
describe("generated brand files", () => {
  it("match the mark geometry (run `node packaging/brand/generate.ts` after editing @loadpath/brand)", () => {
    for (const name of ["mark-color-dark.svg", "mark-mono-light.svg", "favicon.svg"]) {
      expect(brand(name)).toContain(`d="${ENGINEER_PATH}"`)
      expect(brand(name)).toContain(`d="${AGENT_PATH}"`)
    }
  })
})

// WCAG 2.2 1.4.11: the agent bracket is a graphic that carries meaning, so it needs 3:1
// against the canvas it sits on, in both themes.
describe("agent bracket contrast", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8")
  const token = (selector: string, name: string) => {
    const start = css.indexOf(`${selector} {`)
    const body = css.slice(start, css.indexOf("\n}", start))
    const hex = new RegExp(`--${name}:\\s*#([0-9a-f]{6});`, "i").exec(body)?.[1]
    if (!hex) throw new Error(`--${name} missing in ${selector}`)
    return hex
  }

  it.each(['[data-theme="dark"]', '[data-theme="light"]'])("holds 3:1 on the %s canvas", (sel) => {
    expect(ratio(token(sel, "agent"), token(sel, "canvas"))).toBeGreaterThanOrEqual(3)
  })
})
