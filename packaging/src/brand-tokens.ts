/*
 * The colour tokens brand artwork is drawn from: one theme block of apps/web/src/styles.css, so the
 * app icon, the favicons and the DMG window follow the app's own palette.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

export const STYLES_CSS = join(import.meta.dirname, "..", "..", "apps", "web", "src", "styles.css")

export type ThemeSelector = '[data-theme="dark"]' | '[data-theme="light"]'

/** A reader for one theme's `--name: #rrggbb;` tokens; throws when a token is missing or not hex. */
export const themeTokens = (
  selector: ThemeSelector,
  css: string = readFileSync(STYLES_CSS, "utf8"),
): ((name: string) => string) => {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no ${selector} block in styles.css`)
  const body = css.slice(start, css.indexOf("\n}", start))
  return (name) => {
    const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6});`).exec(body)
    if (!m?.[1]) throw new Error(`--${name} is not a hex colour in ${selector}`)
    return m[1]
  }
}
