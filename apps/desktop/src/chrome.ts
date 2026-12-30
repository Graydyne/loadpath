import type { BrowserWindowConstructorOptions } from "electron"
import type { Theme } from "./prefs.ts"

/** The 44px title bar of apps/web (`h-11`); the native controls sit inside it. */
const TITLE_BAR_HEIGHT = 44

/** `--app` of each theme in apps/web/src/styles.css: the window's paint before the page loads. */
export const THEME_BACKGROUND: Record<Theme, string> = { dark: "#0b0b0d", light: "#f6f6f7" }
const SYMBOL_COLOR: Record<Theme, string> = { dark: "#d4d4d8", light: "#3f3f46" }

type Chrome = Pick<
  BrowserWindowConstructorOptions,
  "backgroundColor" | "title" | "titleBarStyle" | "trafficLightPosition" | "titleBarOverlay"
>

/**
 * The native title bar is hidden; the page's bar is the title bar (drag regions by
 * `[data-drag-region]` in styles.css). macOS keeps its traffic lights, centred in the 44px bar:
 * (44 − 14) / 2 = 15. Windows draws its caption buttons as an overlay of the same height.
 */
export const windowChrome = (platform: NodeJS.Platform, theme: Theme): Chrome => {
  const backgroundColor = THEME_BACKGROUND[theme]
  if (platform === "darwin")
    return { backgroundColor, titleBarStyle: "hidden", trafficLightPosition: { x: 14, y: 15 } }
  if (platform === "win32")
    return {
      backgroundColor,
      titleBarStyle: "hidden",
      titleBarOverlay: overlay(theme),
    }
  return { backgroundColor }
}

/** A test copy keeps the system's title bar, which says what it is: nobody takes it for their app. */
export const testCopyChrome = (theme: Theme): Chrome => ({
  backgroundColor: THEME_BACKGROUND[theme],
  title: "Loadpath test copy",
})

export const overlay = (theme: Theme) => ({
  color: "#00000000",
  symbolColor: SYMBOL_COLOR[theme],
  height: TITLE_BAR_HEIGHT,
})
