/**
 * The Loadpath mark ("Pair"): two brackets clasping one square opening, the engineer's in ink and
 * the agent's in the agent violet. One source for the app's `Logo`, the exported report, and the
 * static files `packaging/brand/generate.ts` writes (public/brand, favicon, desktop app icon).
 *
 * Drawn on a 24-unit grid with every edge on a multiple of 1.5 units, so at 16px each edge lands
 * on a whole pixel: bars are 3px and the two gaps 2px. No imports, so Node can run it directly.
 */

export const MARK_VIEWBOX = "0 0 24 24"

/** The engineer's bracket: a stem and a foot, an L. */
export const ENGINEER_PATH = "M3 3h4.5v13.5h6V21H3z"

/** The agent's bracket: the same L turned half a turn, closing the square. */
export const AGENT_PATH = "M21 21h-4.5V7.5h-6V3H21z"

/**
 * The wordmark beside the mark, in the title bar's proportions (16px mark, 8px gap, 13px
 * semibold Inter) scaled to the 24-unit grid.
 */
export const WORDMARK = {
  text: "Loadpath",
  fontSize: 19.5,
  fontWeight: 600,
  x: 36,
  baseline: 19,
  /** Inter 600 advance of "Loadpath", 4.558 em, measured in Chrome from the bundled font. */
  width: 125,
} as const

export type MarkTone = "color" | "mono"

/**
 * `color` paints the agent bracket with `agentColor`; `mono` paints both brackets with
 * `inkColor` and has no agent colour to pass. Colours are any CSS colour: a hex,
 * `currentColor`, `var(--agent)`. `size` is the rendered px, 24 by default.
 */
export type MarkSvgOptions =
  | { readonly tone: "mono"; readonly inkColor: string; readonly size?: number }
  | {
      readonly tone: "color"
      readonly inkColor: string
      readonly agentColor: string
      readonly size?: number
    }

/** The mark as a standalone SVG string (for HTML exports and generated files). */
export function markSvg(options: MarkSvgOptions): string {
  const { inkColor, size = 24 } = options
  const agent = options.tone === "color" ? options.agentColor : inkColor
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${MARK_VIEWBOX}">` +
    `<path d="${ENGINEER_PATH}" fill="${inkColor}"/>` +
    `<path d="${AGENT_PATH}" fill="${agent}"/></svg>`
  )
}
