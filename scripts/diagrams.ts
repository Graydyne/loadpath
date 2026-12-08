// The README's diagrams: each docs/diagrams/<name>.mmd is drawn by pele into
// docs/images/<name>-dark.svg and <name>-light.svg, in Loadpath's colours. GitHub runs no script in
// a README, so the SVGs are committed; test/diagrams.test.ts fails when one differs from what this
// draws. Run `bun run diagrams` after editing a .mmd file.
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { render } from "pele"

const ROOT = join(import.meta.dirname, "..")
const SOURCES = join(ROOT, "docs/diagrams")
const IMAGES = join(ROOT, "docs/images")

export type Theme = "dark" | "light"

/** pele's colour variables, each taken from a Loadpath token. */
interface Palette {
  readonly bg: string
  readonly fg: string
  readonly muted: string
  readonly line: string
  readonly surface: string
  readonly "surface-alt": string
  readonly border: string
  readonly accent: string
}

const PALETTES: Record<Theme, Palette> = {
  // The viewport's slate (packages/viewport/src/tokens.css), so the diagram sits with the app's 3D view.
  dark: {
    bg: "#2e3440", // --vp-top
    fg: "#eceff4", // --vp-cube
    muted: "#a6a8ae", // --vp-part
    line: "#a6a8ae", // --vp-part
    surface: "#3b414c", // --vp-grid
    "surface-alt": "#494f5a", // --vp-grid-major
    border: "#555e6e", // --vp-cube-line
    accent: "#4c8dff", // --brand
  },
  // The light theme's surfaces (apps/web/src/styles.css, [data-theme="light"]).
  light: {
    bg: "#f6f6f7", // --canvas
    fg: "#0b0b0d", // --ink-1
    muted: "#52525b", // --ink-3
    line: "#6b6b76", // --ink-4
    surface: "#ffffff", // --surface-2
    "surface-alt": "#f0f0f2", // --surface-3
    border: "#cdcdd3", // --hairline-3
    accent: "#1f68c0", // --brand
  },
}

/** The app's Inter first; through <img> an SVG loads no web font, so the system's sans stands in. */
const FONT =
  'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
/** Panels' corner radius (docs/DESIGN.md). */
const RADIUS = 10

const SVG_OPEN = /^<svg [^>]*style="/

/** One diagram in one theme, as a standalone SVG with its colours inlined. */
export const drawDiagram = (source: string, theme: Theme): string => {
  const { svg, width, height } = render(source, {
    fontFamily: FONT,
    fontSize: 15,
    padding: 16,
    // A README image keeps its direction at any width; links and images would fetch from GitHub.
    autoDirection: false,
    links: false,
    images: false,
    config: { flowchart: { rankSpacing: 28 } },
  })
  if (!SVG_OPEN.test(svg)) throw new Error("pele's <svg> has no style attribute to theme")
  const vars = Object.entries(PALETTES[theme])
    .map(([name, value]) => `--pele-${name}:${value};`)
    .join("")
  const backdrop = `<rect width="${width}" height="${height}" rx="${RADIUS}" fill="var(--_bg)"/>`
  return `${svg
    .replace(SVG_OPEN, (open) => `${open}${vars}`)
    .replace(/^<svg [^>]*>/, (open) => `${open}${backdrop}`)}\n`
}

/** Every diagram file this draws, by absolute path, with its contents. */
export const drawAll = (): Map<string, string> =>
  new Map(
    readdirSync(SOURCES)
      .filter((f) => f.endsWith(".mmd"))
      .flatMap((f) => {
        const source = readFileSync(join(SOURCES, f), "utf8")
        const name = f.slice(0, -".mmd".length)
        return (["dark", "light"] as const).map((theme): [string, string] => [
          join(IMAGES, `${name}-${theme}.svg`),
          drawDiagram(source, theme),
        ])
      }),
  )

if (import.meta.main) {
  for (const [file, svg] of drawAll()) {
    writeFileSync(file, svg)
    process.stdout.write(`wrote ${file.slice(ROOT.length + 1)} (${svg.length} bytes)\n`)
  }
}
