import { COMMAND_VALUE_SCHEMAS, formatNumber } from "@loadpath/contracts"
import { isFileOrSetName } from "@/lib/middle-truncate"
/**
 * Automated checks for the hard rules in docs/DESIGN.md, run over rendered DOM (the /states gallery,
 * in both themes). Each rule is small and names the DESIGN.md rule it enforces. The DOM walk is
 * `checkDesignRules`; the colour and number logic below it is pure and unit-tested.
 */

export type RuleId =
  | "no-eyebrows"
  | "no-badges"
  | "no-label-above-value"
  | "no-subtext"
  | "one-accent-only-fail"
  | "facts-wrap-whole"
  | "consistent-precision"
  | "contrast-aa"
  | "never-truncated"
  | "no-command-ids"
  | "page-scrolls"
  | "tree-row-one-line"
  | "no-nested-boxes"
  | "no-dim-after-label"
  | "no-e-notation"
  | "thousands-grouped"
  | "no-raw-uri"
  | "overlays-apart"
  | "text-off-panels"
  | "panels-fit"
  | "text-in-its-box"
  | "menu-row-clear"
  | "names-cut-in-the-middle"
  | "no-edge-accent"
  | "no-sparkles"
  | "stable-slot"
  | "one-filled-run"
  | "icon-button-names-its-action"
  | "planted-missed"

export interface Violation {
  readonly rule: RuleId
  readonly message: string
  /** A short path to the element, e.g. "section[aria-label=Verdict] > p.text-xs". */
  readonly where: string
  readonly text: string
}

const DESIGN = "docs/DESIGN.md"
/** The most words an icon button's name may have: a verb and what it acts on, not a sentence. */
const ACTION_NAME_WORDS = 6
const RULE_TEXT: Record<RuleId, string> = {
  "no-eyebrows": `${DESIGN} Hard rules, "No eyebrows": small uppercase or letter-spaced label`,
  "no-badges": `${DESIGN} Hard rules, "No badges": pill-shaped element with text`,
  "no-label-above-value": `${DESIGN} Hard rules, "no label-above-value stat blocks": muted label stacked over a value`,
  "no-subtext": `${DESIGN} Hard rules, "no subtext": muted line directly under a value`,
  "one-accent-only-fail": `${DESIGN} Hard rules, "One colour accent per card at most, and only for fail"`,
  "facts-wrap-whole": `${DESIGN} Hard rules, "Say it in one sentence or one plain row": a "·"-separated fact breaks across lines`,
  "consistent-precision": `${DESIGN} Visual language, "instrument-panel precision": numbers in one list with mixed decimals`,
  "contrast-aa": `${DESIGN} Visual language, "Every text token pair is held to WCAG AA"`,
  "no-command-ids": `${DESIGN} Copy, "plain, short, specific": a command id like support.add shown to a person`,
  "never-truncated": `${DESIGN} Outside references, "the solver run shows its real stage": text marked data-never-truncate is cut off`,
  "page-scrolls": `A page taller than the window must scroll (the full-bleed workspace clips itself, never the body)`,
  "tree-row-one-line": `${DESIGN} Visual language, "Compact rows (28px)": a tree row is one line`,
  "no-nested-boxes": `${DESIGN} Outside references, "Spacing over boxes ... no nested panels": a bordered box inside a bordered box`,
  "no-dim-after-label": `${DESIGN} Hard rules, "no subtext": grey description after a label; say it inline or drop it`,
  "no-e-notation": `${DESIGN} Copy, "plain, short, specific": a number in exponent form ("1.25e6")`,
  "thousands-grouped": `${DESIGN} Visual language, "instrument-panel precision": a number of four or more digits without its thousands grouped`,
  "no-raw-uri": `${DESIGN} Copy, "plain, short, specific": a part named by its raw URI or query string`,
  "overlays-apart": `${DESIGN} Information density, "Panels float over it": two floating layers overlap`,
  "text-off-panels": `${DESIGN} Viewport, "the legend never covers them": text outside every floating panel (a status line, a label) sits on one`,
  "panels-fit": `${DESIGN} Information density, "Panels float over it": a floating panel's content spills out of it, or the panel spills out of its overlay column or the canvas`,
  "names-cut-in-the-middle": `A file or set name differs at its end ("…_revC.step"), so it gives way in the middle (MiddleName), never at its end`,
  "text-in-its-box": `A bordered box (a field, a chip, a button) whose content runs out of its side: a long name or value must wrap, truncate with a way to read it, or give way, never spill past the border`,
  "menu-row-clear": `A menu row's label touches its check mark or is cut off by the menu: the menu is as wide as its longest row, and the mark keeps clear space after the label`,
  "no-sparkles": `${DESIGN} Agents, "one quiet agent marker": a sparkle icon; an agent is marked by the agent dot (common/AgentMark), never sparkles`,
  "no-edge-accent": `${DESIGN} Hard rules, "One colour accent per card at most, and only for fail": a coloured stripe on a panel's edge; a panel is a plain surface`,
  "stable-slot": `A control keeps its place in every state of its slot (data-stable-slot): a part (data-stable-part) moved or resized between states, so it jumps under the pointer`,
  "one-filled-run": `${DESIGN} Hard rules, "One filled primary action per view": a filled Run outside the command bar's Run study; any other Run is an outline or text button`,
  "icon-button-names-its-action": `An icon button's accessible name is its action ("Undo"), at most ${ACTION_NAME_WORDS} words; what it will do now goes in its tooltip and description, or a search for a word in that text (an agent asking for "Add") finds the button`,
  "planted-missed": `A planted fixture (data-planted) must break its rule; the rule did not fire, so the check is broken`,
}

// ---------------------------------------------------------------------------------------------
// Pure helpers

/** Every command id, from the contract: file names and geometry names (face.top) are not ids. */
const COMMAND_IDS: ReadonlySet<string> = new Set(Object.keys(COMMAND_VALUE_SCHEMAS))

/**
 * An icon button's name is an action ("Undo", "Close Bracket study"), not a state sentence. A
 * bracket qualifies a name in it ("Claude Code (Maya's MacBook Pro)") and is not counted.
 */
export const isActionName = (name: string): boolean =>
  name
    .replace(/\([^()]*\)/g, " ")
    .trim()
    .split(/\s+/).length <= ACTION_NAME_WORDS

/** A button label that names a Run ("Run again", "Run study"), but not "Running" or "Rerun". */
export const isRunLabel = (text: string): boolean => /^Run\b/.test(text.trim())

/** The first command id in a text ("support.add"), or null. */
export function commandIdIn(text: string): string | null {
  for (const m of text.matchAll(/\b[a-z]+\.[a-zA-Z]+\b/g)) if (COMMAND_IDS.has(m[0])) return m[0]
  return null
}

/**
 * A two-column table whose first column names each row ("Young's modulus | 68.9") is a property
 * sheet: every row is a different quantity with its own precision, not one list of numbers.
 */
export function isPropertySheet(rows: readonly (readonly string[])[]): boolean {
  return (
    rows.length > 0 &&
    rows.every(
      (r) => r.length === 2 && decimalsOf(r[0] ?? "") === null && /\p{L}/u.test(r[0] ?? ""),
    )
  )
}

/** A number written in exponent form ("1.25e6", "3.12e−5"), or null. */
function eNotationIn(text: string): string | null {
  return /(?<![\w.])\d+(?:\.\d+)?e[−-]?\d+\b/.exec(text)?.[0] ?? null
}

const UNIT_WORDS = "mm|cm|m|N|kN|MPa|GPa|kPa|Pa|psi|ksi|in|lbf|kg|g|s|ms|elements|nodes|faces|items"
/**
 * A quantity of four or more digits printed without grouping ("1500 mm"), or any bare run of five
 * or more digits ("26001"); years in dates and ids with letters around them are not quantities.
 */
function ungroupedIn(text: string): string | null {
  const quantity = new RegExp(`(?<![\\w.,:#/-])\\d{4,}(?:\\.\\d+)?(?=\\s?(?:${UNIT_WORDS})\\b)`)
  const bare = /(?<![\w.,:#/-])\d{5,}(?![\w.,:/-])/
  return quantity.exec(text)?.[0] ?? bare.exec(text)?.[0] ?? null
}

/** A part named by what the agent sent rather than a name: a URI scheme or a query string. */
function rawUriIn(text: string): string | null {
  return /\b[a-z][a-z0-9+.-]*:\/\/\S+|[\w.-]+\?[\w-]+=[^\s]*/i.exec(text)?.[0] ?? null
}

export type Rgba = readonly [number, number, number, number]

export type Side = "top" | "right" | "bottom" | "left"
const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" }
const SIDES: readonly Side[] = ["top", "right", "bottom", "left"]
/** Colourful enough to read as an accent, not a grey hairline. */
const accentColour = (c: Rgba | null): boolean =>
  c !== null && c[3] > 0.3 && (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) / 255 > 0.2

/**
 * The side of a box whose border is a coloured accent stripe: a chromatic border on one side that
 * the opposite side does not repeat (a uniform coloured ring is a focus or selection state).
 */
export function edgeAccentIn(
  widths: Readonly<Record<Side, number>>,
  colours: Readonly<Record<Side, Rgba | null>>,
): Side | null {
  for (const side of SIDES) {
    if (widths[side] < 1 || !accentColour(colours[side])) continue
    const o = OPPOSITE[side]
    if (widths[o] !== widths[side] || !accentColour(colours[o])) return side
  }
  return null
}

/** An inset box-shadow drawn as a coloured stripe on one edge ("inset 3px 0 0 orange"). */
export function insetAccentIn(boxShadow: string): boolean {
  for (const layer of boxShadow.split(/,(?![^(]*\))/)) {
    if (!/\binset\b/.test(layer)) continue
    const colour = parseColor(/(rgba?\([^)]*\)|color\([^)]*\))/.exec(layer)?.[1] ?? "")
    const [x = 0, y = 0] = [
      ...layer.replace(/(rgba?|color)\([^)]*\)/g, "").matchAll(/(-?[\d.]+)px/g),
    ].map((m) => Number(m[1]))
    if ((x !== 0 || y !== 0) && accentColour(colour)) return true
  }
  return false
}

/** Parse a computed CSS colour: rgb()/rgba(), or color(srgb …) as Chrome reports some. */
export function parseColor(css: string): Rgba | null {
  const rgb = /^rgba?\(([^)]+)\)$/.exec(css.trim())
  if (rgb) {
    const parts = (rgb[1] ?? "")
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number)
    const [r = 0, g = 0, b = 0, a = 1] = parts
    return [r, g, b, a]
  }
  const srgb = /^color\(srgb ([^)]+)\)$/.exec(css.trim())
  if (srgb) {
    const parts = (srgb[1] ?? "")
      .split(/[\s/]+/)
      .filter(Boolean)
      .map(Number)
    const [r = 0, g = 0, b = 0, a = 1] = parts
    return [r * 255, g * 255, b * 255, a]
  }
  return null
}

/** The colours of a CSS gradient's stops, as computed ("linear-gradient(90deg, rgb(…) 25%, …)"). */
export function gradientStops(image: string): Rgba[] {
  return [...image.matchAll(/(?:rgba?|color)\([^)]*\)/g)].flatMap((m) => {
    const c = parseColor(m[0])
    return c ? [c] : []
  })
}

/** `top` drawn over an opaque `bottom`. */
export const over = (top: Rgba, bottom: Rgba): Rgba => {
  const a = top[3]
  return [
    top[0] * a + bottom[0] * (1 - a),
    top[1] * a + bottom[1] * (1 - a),
    top[2] * a + bottom[2] * (1 - a),
    1,
  ]
}

const lin = (c: number) => {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const luminance = (c: Rgba) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])

export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** HSL-style chroma, 0..1: how far a colour is from grey. */
export const chroma = (c: Rgba) => (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) / 255

const distance = (a: Rgba, b: Rgba) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** The token a chromatic colour comes from, by nearest match; null when it matches none. */
export function nearestToken(c: Rgba, tokens: ReadonlyMap<string, Rgba>): string | null {
  let best: string | null = null
  let bestD = 40
  for (const [name, t] of tokens) {
    const d = distance(c, t)
    if (d < bestD) [best, bestD] = [name, d]
  }
  return best
}

/** Decimals a number label shows: "50.98" → 2, "5.10" → 2, "1,234" → 0. Null when not a number. */
export function decimalsOf(text: string): number | null {
  const m = /^[−-]?[\d,]+(?:\.(\d+))?(?:\s?[A-Za-z%/^()0-9]*)?$/.exec(text.trim())
  if (!m) return null
  return m[1]?.length ?? 0
}

/** Status colours: only fail may be an accent (DESIGN.md). */
const STATUS_TOKENS = ["fail", "warn", "pass"] as const
/**
 * Colours that are conventions, not accents: SolidWorks fixture green and load magenta, the agent's
 * violet, the interaction blue. They mark what a thing is, never how it is doing.
 */
const CONVENTION_TOKENS = [
  "fixture",
  "load",
  "agent",
  "agent-ink",
  "brand",
  "brand-ink",
  "vp-selected",
  "vp-preview",
  "vp-axis-x",
  "vp-axis-y",
  "vp-axis-z",
]

// ---------------------------------------------------------------------------------------------
// DOM walk

/** A layer floating over the canvas: a panel, floating chrome, or a bare mark (data-floating). */
const FLOATING = ".dock, .float, [data-floating]"
const CARD =
  ".dock, .float, [data-slot=card], [data-slot=popover-content], [role=dialog], [data-gallery-card]"
const INTERACTIVE =
  "button, a, input, select, textarea, [role=button], [role=tab], [role=option], [role=menuitem], [role=treeitem], [data-slot=kbd], kbd"

function where(el: Element): string {
  const parts: string[] = []
  let e: Element | null = el
  for (let i = 0; e && i < 3; i++, e = e.parentElement) {
    const label = e.getAttribute("aria-label")
    const cls = [...e.classList].slice(0, 2).join(".")
    parts.unshift(
      `${e.tagName.toLowerCase()}${label ? `[aria-label=${label}]` : cls ? `.${cls}` : ""}`,
    )
  }
  return parts.join(" > ")
}

/** What a box holds, for a report: a middle-cut name whole, else the box's own text. */
const nameIn = (el: Element) =>
  el.querySelector("[data-middle-name]")?.getAttribute("title") ?? ownText(el)

/** Text directly inside the element (not in child elements), collapsed. */
const ownText = (el: Element) =>
  [...el.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent ?? "")
    .join("")
    .replace(/\s+/g, " ")
    .trim()

/** The nearest ancestor that cuts off what spills out of it (overflow hidden or clip), if any. */
function clipperOf(el: Element): Element | null {
  for (let e = el.parentElement; e !== null; e = e.parentElement) {
    const s = getComputedStyle(e)
    if ([s.overflowX, s.overflowY].some((o) => o === "hidden" || o === "clip")) return e
  }
  return null
}

const visible = (el: Element) => {
  const r = el.getBoundingClientRect()
  const s = getComputedStyle(el)
  return (
    r.width > 0 &&
    r.height > 0 &&
    s.visibility !== "hidden" &&
    s.display !== "none" &&
    Number(s.opacity) > 0.05
  )
}

function backgroundOf(el: Element): Rgba {
  const layers: Rgba[] = []
  for (let e: Element | null = el; e; e = e.parentElement) {
    const c = parseColor(getComputedStyle(e).backgroundColor)
    if (c && c[3] > 0) {
      layers.push(c)
      if (c[3] >= 1) break
    }
  }
  const page = parseColor(getComputedStyle(document.body).backgroundColor) ?? [0, 0, 0, 1]
  return layers.reduceRight<Rgba>(
    (acc, c) => over(c, acc),
    page[3] >= 1 ? page : [255, 255, 255, 1],
  )
}

function readTokens(names: readonly string[]): Map<string, Rgba> {
  const probe = document.createElement("span")
  document.body.append(probe)
  const out = new Map<string, Rgba>()
  for (const n of names) {
    probe.style.color = `var(--${n})`
    const c = parseColor(getComputedStyle(probe).color)
    if (c && chroma(c) > 0.12) out.set(n, c)
  }
  probe.remove()
  return out
}

/** One colour token as the page resolves it, whatever its chroma (primary is near-black or white). */
function readToken(name: string): Rgba | null {
  const probe = document.createElement("span")
  document.body.append(probe)
  probe.style.color = `var(--${name})`
  const c = parseColor(getComputedStyle(probe).color)
  probe.remove()
  return c
}

/** Muted = drawn in the dim or faint ink (or close to it). */
function mutedTest(): (c: Rgba) => boolean {
  const probe = document.createElement("span")
  document.body.append(probe)
  const dims: Rgba[] = []
  for (const n of ["text-dim", "text-faint"]) {
    probe.style.color = `var(--${n})`
    const c = parseColor(getComputedStyle(probe).color)
    if (c) dims.push(c)
  }
  probe.remove()
  return (c) => dims.some((d) => distance(c, d) < 12)
}

const isValue = (t: string) => /\d/.test(t) && t.length <= 24
const isLabel = (t: string) => !/\d/.test(t) && t.split(" ").length <= 3 && t.length <= 24

/** Colour tokens the element or its nearby ancestors name in classes or attributes. */
function declaredTokens(el: Element): string[] {
  const out: string[] = []
  let e: Element | null = el
  for (let i = 0; e && i < 4; i++, e = e.parentElement) {
    const text = ["class", "style", "fill", "stroke", "color"]
      .map((a) => e?.getAttribute(a) ?? "")
      .join(" ")
    for (const m of text.matchAll(
      /(?:var\(--|\b(?:text|bg|fill|stroke|ring|border)-)([a-z][a-z-]*)/g,
    ))
      if (m[1]) out.push(m[1])
  }
  return out
}

/** Run every rule over `root` (an entry in the gallery, or any rendered subtree). */
export function checkDesignRules(root: Element): Violation[] {
  const found: { readonly el: Element; readonly v: Violation }[] = []
  const add = (rule: RuleId, el: Element, text: string, detail = "") =>
    found.push({
      el,
      v: {
        rule,
        message: `${RULE_TEXT[rule]}${detail ? ` (${detail})` : ""}.`,
        where: where(el),
        text,
      },
    })
  const isMuted = mutedTest()
  const status = readTokens(STATUS_TOKENS)
  const convention = readTokens(CONVENTION_TOKENS)
  const all = [...root.querySelectorAll("*")].filter(visible)
  const texts = all.filter(
    (el) => ownText(el) !== "" && !el.closest("svg, canvas, [aria-hidden=true]"),
  )

  for (const el of texts) {
    const text = ownText(el)
    const s = getComputedStyle(el)
    const size = parseFloat(s.fontSize)

    // Command ids belong to agents and the wire; people read what is happening in words. Code is
    // the wire shown verbatim on request (an activity row's call), under its row's words.
    const id = verbatim(el) ? null : commandIdIn(text)
    if (id !== null) add("no-command-ids", el, text, id)
    const color = parseColor(s.color) ?? [0, 0, 0, 1]

    // Eyebrows: small text set in capitals or tracked out.
    const tracked = parseFloat(s.letterSpacing) / size > 0.04
    if (size <= 13 && /[a-z]{2}/i.test(text) && (s.textTransform === "uppercase" || tracked))
      add(
        "no-eyebrows",
        el,
        text,
        s.textTransform === "uppercase" ? "uppercase" : `letter-spacing ${s.letterSpacing}`,
      )

    // Contrast AA against what is actually behind the text.
    if (!el.closest(":disabled, [aria-disabled=true], [data-disabled]")) {
      const bg = backgroundOf(el)
      // Gradient-clipped text (the shimmer) is as legible as its dimmest stop.
      const inks =
        s.backgroundClip === "text" || s.getPropertyValue("-webkit-background-clip") === "text"
          ? gradientStops(s.backgroundImage)
          : [color]
      const ratio = Math.min(...inks.map((ink) => contrastRatio(over(ink, bg), bg)))
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) add("contrast-aa", el, text, `${formatNumber(ratio, 3)}:1`)
    }

    // A "·"-separated row must break between facts, never inside one.
    if (text.includes(" · ")) {
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue
        const value = node.textContent ?? ""
        let start = 0
        for (const fact of value.split(" · ")) {
          const range = document.createRange()
          range.setStart(node, start)
          range.setEnd(node, start + fact.length)
          const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)))
          if (tops.size > 1) add("facts-wrap-whole", el, fact.trim())
          start += fact.length + 3
        }
      }
    }
  }

  // Badges: a non-interactive pill (fully rounded, own fill or ring) holding text.
  for (const el of all) {
    if (el.matches(INTERACTIVE) || el.closest(INTERACTIVE)) continue
    const text = el.textContent?.trim() ?? ""
    if (text === "" || text.length > 40) continue
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const radius = parseFloat(s.borderTopLeftRadius)
    const filled =
      (parseColor(s.backgroundColor)?.[3] ?? 0) > 0 ||
      parseFloat(s.borderTopWidth) > 0 ||
      s.boxShadow !== "none"
    if (filled && r.height <= 28 && r.width > r.height * 1.4 && radius >= r.height / 2 - 1)
      add("no-badges", el, text)
  }

  // Stacked label/value and subtext: muted short text directly above or below a value.
  for (const a of texts) {
    const ta = ownText(a)
    const ca = parseColor(getComputedStyle(a).color)
    // A table's column header over its column is a table, not a stat block.
    if (!ca || !isMuted(ca) || a.closest("th, thead, tfoot")) continue
    const ra = a.getBoundingClientRect()
    for (const b of texts) {
      if (a === b || a.contains(b) || b.contains(a)) continue
      const tb = ownText(b)
      const cb = parseColor(getComputedStyle(b).color)
      if (!cb || isMuted(cb) || !isValue(tb)) continue
      const rb = b.getBoundingClientRect()
      if (Math.abs(ra.left - rb.left) > 2) continue
      if (isLabel(ta) && rb.top - ra.bottom >= -1 && rb.top - ra.bottom <= 6)
        add("no-label-above-value", a, `${ta} / ${tb}`)
      if (ra.top - rb.bottom >= -1 && ra.top - rb.bottom <= 6) add("no-subtext", a, `${tb} / ${ta}`)
    }
  }

  // Accents per card: status colours other than fail, unknown colours, or more than one.
  const cards = new Map<Element, Map<string, Element>>()
  for (const el of all) {
    if (el.closest("canvas")) continue
    const s = getComputedStyle(el)
    const colors = [
      s.color,
      s.backgroundColor,
      el instanceof SVGElement ? s.fill : "",
      el instanceof SVGElement ? s.stroke : "",
    ]
    const own =
      el.matches("svg *, svg") ||
      ownText(el) !== "" ||
      (parseColor(s.backgroundColor)?.[3] ?? 0) > 0
    if (!own) continue
    for (const css of colors) {
      const c = css ? parseColor(css) : null
      if (!c || c[3] < 0.3 || chroma(c) < 0.18) continue
      if (css === s.color && !el.matches("svg, svg *") && ownText(el) === "") continue
      // The token the markup names (text-fixture, var(--fail)) decides; two tokens can share a
      // hue (fixture green and pass green), so the colour alone is a fallback.
      const named = declaredTokens(el).find((t) => convention.has(t) || status.has(t))
      const token =
        named ?? nearestToken(c, status) ?? nearestToken(c, convention) ?? `unknown ${css}`
      if (CONVENTION_TOKENS.includes(token)) continue
      const card = el.closest(CARD) ?? root
      const seen = cards.get(card) ?? new Map<string, Element>()
      if (!seen.has(token)) seen.set(token, el)
      cards.set(card, seen)
    }
  }
  for (const [card, seen] of cards) {
    for (const [token, el] of seen)
      if (token !== "fail")
        add("one-accent-only-fail", el, el.textContent?.trim().slice(0, 40) ?? "", token)
    if (seen.size > 1)
      add(
        "one-accent-only-fail",
        card,
        [...seen.keys()].join(", "),
        `${seen.size} accents in one card`,
      )
  }

  // Numbers in one list (siblings, or one table column) share a precision.
  // Keyed by the element itself (a table plus column, or a parent), never by a path string: two
  // tables with the same path are still two lists.
  const columns = new Map<Element, Map<number, Element[]>>()
  const siblings = new Map<Element, Element[]>()
  for (const el of texts) {
    if (decimalsOf(ownText(el)) === null || !el.parentElement) continue
    const cell = el.closest("td")
    const table = cell?.closest("table")
    const sheet = (t: Element) =>
      isPropertySheet(
        [...t.querySelectorAll("tbody tr")].map((tr) =>
          [...tr.children].map((c) => c.textContent?.trim() ?? ""),
        ),
      )
    if (cell && table && cell.parentElement) {
      if (sheet(table)) continue
      const col = [...cell.parentElement.children].indexOf(cell)
      const byCol = columns.get(table) ?? new Map<number, Element[]>()
      byCol.set(col, [...(byCol.get(col) ?? []), el])
      columns.set(table, byCol)
    } else if (!el.closest("th")) {
      siblings.set(el.parentElement, [...(siblings.get(el.parentElement) ?? []), el])
    }
  }
  const groups = [...siblings.values(), ...[...columns.values()].flatMap((m) => [...m.values()])]
  for (const els of groups) {
    if (els.length < 3) continue
    const decimals = new Set(els.map((e) => decimalsOf(ownText(e))))
    if (decimals.size > 1) {
      const first = els[0] as Element
      add(
        "consistent-precision",
        first.parentElement ?? first,
        els.map((e) => ownText(e)).join(", "),
      )
    }
  }

  // One filled Run per view: the command bar's Run study (its slot) is the only filled one.
  const primary = readToken("primary")
  if (primary)
    for (const el of root.querySelectorAll("[data-slot=button]")) {
      const text = el.textContent?.trim() ?? ""
      if (!visible(el) || el.closest('[data-stable-slot="run-control"]') || !isRunLabel(text))
        continue
      const bg = parseColor(getComputedStyle(el).backgroundColor)
      if (bg && bg[3] > 0 && distance(bg, primary) < 2) add("one-filled-run", el, text)
    }

  // An icon button is found by its name; state text in it matches searches for other actions.
  for (const el of root.querySelectorAll("button, [role=button]")) {
    const name = el.getAttribute("aria-label")
    if (name === null || !visible(el) || (el as HTMLElement).innerText.trim() !== "") continue
    if (!isActionName(name)) add("icon-button-names-its-action", el, name)
  }

  // Sparkles are the stock "AI" look; the agent is the dot (common/AgentMark).
  for (const svg of root.querySelectorAll("svg.lucide-sparkle, svg.lucide-sparkles"))
    if (visible(svg))
      add("no-sparkles", svg, svg.closest("[aria-label]")?.getAttribute("aria-label") ?? "")

  // A panel is a plain surface: no coloured stripe on an edge, whether a border, an inset shadow
  // or a thin coloured element laid along it (audit #8: an orange stripe down the verdict card).
  for (const card of root.querySelectorAll(CARD)) {
    if (!visible(card)) continue
    const rc = card.getBoundingClientRect()
    for (const el of [card, ...card.querySelectorAll("*")]) {
      if (!visible(el) || el.closest("svg, canvas, [data-slot=progress]")) continue
      const s = getComputedStyle(el)
      const px = (side: Side) => parseFloat(s.getPropertyValue(`border-${side}-width`)) || 0
      const col = (side: Side) => parseColor(s.getPropertyValue(`border-${side}-color`))
      const side = edgeAccentIn(
        { top: px("top"), right: px("right"), bottom: px("bottom"), left: px("left") },
        { top: col("top"), right: col("right"), bottom: col("bottom"), left: col("left") },
      )
      const r = el.getBoundingClientRect()
      const stripe =
        el !== card &&
        accentColour(parseColor(s.backgroundColor)) &&
        ((r.width <= 4 && r.height >= 16 && (r.left - rc.left <= 6 || rc.right - r.right <= 6)) ||
          (r.height <= 4 && r.width >= 16 && (r.top - rc.top <= 6 || rc.bottom - r.bottom <= 6)))
      if (side !== null || insetAccentIn(s.boxShadow) || stripe)
        add("no-edge-accent", el, el.textContent?.trim().slice(0, 40) ?? "", side ?? "stripe")
    }
  }

  // A bordered box holds its content: nothing runs out past its side.
  for (const el of all) {
    const s = getComputedStyle(el)
    if (s.overflowX !== "visible") continue
    if (!(parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderRightWidth) > 0)) continue
    if (!el.textContent?.trim()) continue
    const spill = el.scrollWidth - el.clientWidth
    if (spill > 1) add("text-in-its-box", el, nameIn(el), `${spill}px past its side`)
  }

  checkMenuRows(root, add)

  // A file or set name ellipsized at its end hides the part that tells two files apart.
  for (const el of all) {
    if (el.closest("[data-middle-name]") || el.scrollWidth <= el.clientWidth + 1) continue
    if (getComputedStyle(el).textOverflow !== "ellipsis") continue
    const text = el.textContent?.trim() ?? ""
    if (isFileOrSetName(text)) add("names-cut-in-the-middle", el, text)
  }

  // Words that must be read whole (the running stage) are never ellipsized or clipped.
  for (const el of root.querySelectorAll("[data-never-truncate]")) {
    const r = el.getBoundingClientRect()
    let clipped = el.scrollWidth > el.clientWidth + 1
    for (let a = el.parentElement; a && !clipped; a = a.parentElement) {
      if (getComputedStyle(a).overflowX === "visible") continue
      const ra = a.getBoundingClientRect()
      clipped = r.left < ra.left - 1 || r.right > ra.right + 1
    }
    const text = el instanceof HTMLInputElement ? el.value : (el.textContent?.trim() ?? "")
    if (clipped) add("never-truncated", el, text)
  }

  checkLayoutRules(root, all, texts, isMuted, add)
  return planted(root, found, add)
}

type Add = (rule: RuleId, el: Element, text: string, detail?: string) => void

const MENU_ROW = "[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]"
/** Clear space a menu row keeps between its label and its check mark, px. */
const MARK_GAP = 4

/**
 * A menu row's label is measured from its text, not its boxes: a check mark laid absolutely over
 * the row's padding takes no layout space, so the label ran under it and out of the popup (whose
 * edge is a ring, not a border) without any box overflowing where text-in-its-box looks.
 */
function checkMenuRows(root: Element, add: Add) {
  const range = document.createRange()
  for (const row of root.querySelectorAll(MENU_ROW)) {
    if (!visible(row)) continue
    let right = -Infinity
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim() || n.parentElement?.closest("[data-slot$=-indicator], svg"))
        continue
      range.selectNodeContents(n)
      // Text that truncates on purpose ("%CYL…") ends at its own box, not at its full width.
      let end = range.getBoundingClientRect().right
      for (let a = n.parentElement; a && a !== row; a = a.parentElement)
        if (getComputedStyle(a).overflowX !== "visible")
          end = Math.min(end, a.getBoundingClientRect().left + a.clientLeft + a.clientWidth)
      right = Math.max(right, end)
    }
    if (right === -Infinity) continue
    const label = row.textContent?.trim() ?? ""
    let edge = row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight)
    for (let a = row.parentElement; a; a = a.parentElement)
      if (getComputedStyle(a).overflowX !== "visible")
        edge = Math.min(edge, a.getBoundingClientRect().left + a.clientLeft + a.clientWidth)
    const mark = row.querySelector("[data-slot$=-indicator] svg")
    if (right > edge + 1) add("menu-row-clear", row, label, `${Math.round(right - edge)}px cut off`)
    else if (mark && mark.getBoundingClientRect().left - right < MARK_GAP)
      add("menu-row-clear", row, label, "touches its check mark")
  }
}
const related = (a: Element, b: Element) => a === b || a.contains(b) || b.contains(a)

/**
 * Planted fixtures (`data-planted="<rule>"`, gallery/areas/rules.tsx) must break their rule: the
 * expected violation is dropped, and a fixture its rule missed is reported. Other rules still apply
 * inside a fixture, so a fixture breaks exactly one rule.
 */
function planted(
  root: Element,
  found: readonly { readonly el: Element; readonly v: Violation }[],
  add: Add,
): Violation[] {
  const plants = [...root.querySelectorAll("[data-planted]")]
  const expected = (f: { el: Element; v: Violation }) =>
    plants.some((p) => p.getAttribute("data-planted") === f.v.rule && related(p, f.el))
  const before = found.length
  for (const p of plants) {
    const rule = p.getAttribute("data-planted")
    if (!found.some((f) => f.v.rule === rule && related(p, f.el)))
      add("planted-missed", p, rule ?? "", `${rule} did not fire`)
  }
  return [...found.slice(0, before).filter((f) => !expected(f)), ...found.slice(before)].map(
    (f) => f.v,
  )
}

/** Same-line test for two boxes: their vertical centres within 4px. */
const sameLine = (a: DOMRect, b: DOMRect) =>
  Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) <= 4

/** Line boxes a text element's own text breaks into. */
function lineCount(el: Element): number {
  const tops = new Set<number>()
  for (const node of el.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || (node.textContent ?? "").trim() === "") continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top))
  }
  return tops.size
}

/** A box: an element with a visible border or 1px ring on every side, big enough to hold content. */
function isBox(el: Element): boolean {
  if (el.matches(`${INTERACTIVE}, [data-slot^=input], [data-slot^=combobox], [data-slot=kbd]`))
    return false
  const r = el.getBoundingClientRect()
  if (r.width < 40 || r.height < 40) return false
  const s = getComputedStyle(el)
  const border = (["top", "right", "bottom", "left"] as const).every(
    (side) =>
      parseFloat(s.getPropertyValue(`border-${side}-width`)) >= 1 &&
      (parseColor(s.getPropertyValue(`border-${side}-color`))?.[3] ?? 0) > 0.05,
  )
  const ring = /(?:^|,)\s*(?:rgba?\([^)]*\)|color\([^)]*\))\s+0px 0px 0px [0-9.]+px/.test(
    s.boxShadow,
  )
  return border || ring
}

/** Text a person never reads as a quantity or a name: code, keys, inputs. */
const verbatim = (el: Element) => el.closest("code, pre, kbd, [data-slot=kbd], input, textarea")

/** The layout and copy rules over the walk's visible elements and texts. */
function checkLayoutRules(
  root: Element,
  all: readonly Element[],
  texts: readonly Element[],
  isMuted: (c: Rgba) => boolean,
  add: Add,
) {
  // Numbers and names in the words people read.
  for (const el of texts) {
    if (verbatim(el)) continue
    const text = ownText(el)
    const e = eNotationIn(text)
    if (e !== null) add("no-e-notation", el, text, e)
    const ungrouped = ungroupedIn(text)
    if (ungrouped !== null) add("thousands-grouped", el, text, ungrouped)
    const uri = rawUriIn(text)
    if (uri !== null) add("no-raw-uri", el, text, uri)
  }

  // The page scrolls when it is taller than the window; only the workspace clips itself.
  const page = document.scrollingElement ?? document.documentElement
  const clips = [document.documentElement, document.body].some((e) =>
    ["hidden", "clip"].includes(getComputedStyle(e).overflowY),
  )
  if (root.contains(document.body) || root === document.body)
    if (clips && page.scrollHeight > window.innerHeight + 1)
      add(
        "page-scrolls",
        document.body,
        "",
        `${page.scrollHeight}px in a ${window.innerHeight}px window`,
      )

  // A tree row is one 28px line: nothing in it wraps and the row never grows.
  for (const row of root.querySelectorAll("[role=treeitem]")) {
    if (!visible(row)) continue
    const h = row.getBoundingClientRect().height
    const wraps = [row, ...row.querySelectorAll("*")].some(
      (el) => !el.closest("[role=group]") && lineCount(el) > 1,
    )
    if (h > 29 || wraps)
      add(
        "tree-row-one-line",
        row,
        ownText(row) || (row.textContent ?? "").trim().slice(0, 40),
        `${Math.round(h)}px`,
      )
  }

  // Spacing over boxes: a bordered box inside a bordered box or a panel.
  for (const el of all) {
    if (!isBox(el) || el.matches(CARD)) continue
    const outer = el.parentElement?.closest(CARD)
    let box: Element | null = el.parentElement
    while (box && box !== outer && !isBox(box)) box = box.parentElement
    if (box && (isBox(box) || box.matches(CARD)) && box !== root)
      add("no-nested-boxes", el, (el.textContent ?? "").trim().slice(0, 40))
  }

  // No grey description after a label, beside it or under it, outside tables.
  for (const b of texts) {
    if (b.closest("table, [role=table], [role=tooltip]")) continue
    const tb = ownText(b)
    const cb = parseColor(getComputedStyle(b).color)
    if (!cb || !isMuted(cb) || isValue(tb) || tb.split(" ").length < 3) continue
    const rb = b.getBoundingClientRect()
    for (const a of texts) {
      if (related(a, b) || a.closest("table")) continue
      const ca = parseColor(getComputedStyle(a).color)
      if (!ca || isMuted(ca) || !isLabel(ownText(a))) continue
      const ra = a.getBoundingClientRect()
      const beside = sameLine(ra, rb) && rb.left >= ra.right - 1 && rb.left - ra.right <= 12
      const under =
        Math.abs(ra.left - rb.left) <= 2 && rb.top - ra.bottom >= -1 && rb.top - ra.bottom <= 6
      if (beside || under) {
        add("no-dim-after-label", b, `${ownText(a)} / ${tb}`)
        break
      }
    }
  }

  // Floating layers never cover each other. A mark over the canvas with no panel of its own (the
  // axis triad) says so with data-floating.
  const layers = [...root.querySelectorAll(FLOATING)].filter(
    (el) =>
      visible(el) &&
      !el.parentElement?.closest(`${FLOATING}, [role=dialog], [role=menu], [data-slot$=-content]`),
  )
  for (let i = 0; i < layers.length; i++)
    for (let j = i + 1; j < layers.length; j++) {
      const [a, b] = [layers[i], layers[j]] as [Element, Element]
      const ra = a.getBoundingClientRect()
      const rb = b.getBoundingClientRect()
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left)
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top)
      if (w > 1 && h > 1)
        add("overlays-apart", b, where(a), `${Math.round(w)}×${Math.round(h)}px overlap`)
    }

  // Text that is no panel's own (the selection line, a label over the canvas) keeps off every
  // floating panel: the line over the legend's foot read as part of it. Measured by its ink, so a
  // block-wide line beside a panel is not counted.
  for (const t of texts) {
    if (t.closest(`${FLOATING}, [role=dialog], [role=menu], [role=tooltip], [data-slot$=-content]`))
      continue
    const ink = document.createRange()
    ink.selectNodeContents(t)
    // Within its own box: screen-reader-only text spills its words out of a 1px box unseen.
    const ri = ink.getBoundingClientRect()
    const rb = t.getBoundingClientRect()
    const rt = {
      left: Math.max(ri.left, rb.left),
      right: Math.min(ri.right, rb.right),
      top: Math.max(ri.top, rb.top),
      bottom: Math.min(ri.bottom, rb.bottom),
    }
    for (const layer of layers) {
      const rl = layer.getBoundingClientRect()
      const w = Math.min(rt.right, rl.right) - Math.max(rt.left, rl.left)
      const h = Math.min(rt.bottom, rl.bottom) - Math.max(rt.top, rl.top)
      if (w > 1 && h > 1) {
        add(
          "text-off-panels",
          t,
          ownText(t),
          `${where(layer)}, ${Math.round(w)}×${Math.round(h)}px`,
        )
        break
      }
    }
  }

  // Floating panels hold their content, and an overlay column holds its panels.
  for (const el of layers) {
    const s = getComputedStyle(el)
    if (s.overflowY === "auto" || s.overflowY === "scroll") continue
    const spill = el.scrollHeight - el.clientHeight
    if (spill > 1) add("panels-fit", el, ownText(el), `${spill}px of content below the panel`)
  }
  // A panel pushed past the edge of what clips it (the canvas) is cut off, out of reach. Labels
  // pinned to a point on the part (data-pinned) are the label layout's to place, not panels.
  for (const el of layers) {
    if (el.hasAttribute("data-pinned")) continue
    const clip = clipperOf(el)
    if (clip === null) continue
    const r = el.getBoundingClientRect()
    const c = clip.getBoundingClientRect()
    const out = Math.max(c.left - r.left, r.right - c.right, c.top - r.top, r.bottom - c.bottom)
    if (out > 1) add("panels-fit", el, ownText(el), `${Math.round(out)}px past ${where(clip)}`)
  }
  for (const col of root.querySelectorAll("[data-overlay-panels]")) {
    const bottom = col.getBoundingClientRect().bottom
    for (const panel of col.children) {
      const spill = panel.getBoundingClientRect().bottom - bottom
      if (visible(panel) && spill > 1)
        add("panels-fit", panel, where(col), `${Math.round(spill)}px below the column`)
    }
  }

  // Stable slots: every state of one control lays its parts out the same way.
  const slots = new Map<string, Element[]>()
  for (const el of root.querySelectorAll("[data-stable-slot]")) {
    const name = el.getAttribute("data-stable-slot") ?? ""
    slots.set(name, [...(slots.get(name) ?? []), el])
  }
  for (const [name, list] of slots) {
    const widths = new Set(list.map((s) => Math.round(s.getBoundingClientRect().width)))
    if (widths.size > 1)
      add("stable-slot", list[0] as Element, name, `slot widths ${[...widths].join(", ")}px`)
    const parts = new Map<string, { el: Element; box: string }[]>()
    for (const slot of list) {
      const rs = slot.getBoundingClientRect()
      for (const part of slot.querySelectorAll("[data-stable-part]")) {
        if (!visible(part)) continue
        const key = part.getAttribute("data-stable-part") ?? ""
        const r = part.getBoundingClientRect()
        const box = [r.left - rs.left, r.top - rs.top, r.width, r.height]
          .map((n) => Math.round(n))
          .join(",")
        parts.set(key, [...(parts.get(key) ?? []), { el: part, box }])
      }
    }
    for (const [key, seen] of parts) {
      const boxes = new Set(seen.map((p) => p.box))
      if (boxes.size > 1)
        add(
          "stable-slot",
          (seen[0] as { el: Element }).el,
          `${name} ${key}`,
          `x,y,w,h ${[...boxes].join(" | ")}`,
        )
    }
  }
}
