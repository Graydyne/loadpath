import { HATCH_DIM } from "../fields"
import { VIEWPORT_TOKENS } from "../tokens"
import { hex, type Rgb8 } from "./image"

export interface Theme {
  readonly bgTop: Rgb8
  readonly bgBottom: Rgb8
  readonly text: Rgb8
  readonly muted: Rgb8
  readonly panel: Rgb8
  readonly panelBorder: Rgb8
  readonly part: Rgb8
  readonly edge: Rgb8
  readonly grid: Rgb8
  readonly gridMajor: Rgb8
  /** Colour for values above the legend range (e.g. a singular peak clipped out of the scale). */
  readonly above: Rgb8
  /** The undeformed shape's outline over a deformed result. */
  readonly ghost: Rgb8
  /** The two stripe colours of excluded singular regions, as the app's shader mixes them. */
  readonly excludedA: Rgb8
  readonly excludedB: Rgb8
  readonly selected: Rgb8
  readonly fixture: Rgb8
  readonly load: Rgb8
  readonly fail: Rgb8
  /** Triad axis colours, X Y Z. */
  readonly axes: readonly [Rgb8, Rgb8, Rgb8]
}

/** The overlay chrome of a PNG (title, labels, panels): the PNG's own, not viewport tokens. */
const CHROME = {
  dark: { text: "#e9ebee", muted: "#9196a0", panel: "#17181c", panelBorder: "#34363c" },
  light: { text: "#16181c", muted: "#5a606a", panel: "#ffffff", panelBorder: "#cfd3d9" },
} as const

/** The shader dims the stripe in linear light; the same stripe in sRGB, for a PNG. */
const HATCH_DARK = HATCH_DIM ** (1 / 2.2)

const theme = (name: "dark" | "light"): Theme => {
  const t = VIEWPORT_TOKENS[name]
  const c = CHROME[name]
  const above = hex(t.above)
  return {
    bgTop: hex(t.top),
    bgBottom: hex(t.bottom),
    text: hex(c.text),
    muted: hex(c.muted),
    panel: hex(c.panel),
    panelBorder: hex(c.panelBorder),
    part: hex(t.part),
    edge: hex(t.edge),
    grid: hex(t.grid),
    gridMajor: hex(t.gridMajor),
    above,
    ghost: hex(t.ghost),
    excludedA: above,
    excludedB: [above[0] * HATCH_DARK, above[1] * HATCH_DARK, above[2] * HATCH_DARK],
    selected: hex(t.selected),
    fixture: hex(t.fixture),
    load: hex(t.load),
    fail: hex(t.fail),
    axes: [hex(t.axisX), hex(t.axisY), hex(t.axisZ)],
  }
}

/** Derived from VIEWPORT_TOKENS, so a PNG uses the app viewport's colours. */
export const THEMES: Record<"dark" | "light", Theme> = {
  dark: theme("dark"),
  light: theme("light"),
}
