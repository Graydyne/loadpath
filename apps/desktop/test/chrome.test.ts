import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { THEME_BACKGROUND, testCopyChrome, windowChrome } from "../src/chrome.ts"

describe("window chrome", () => {
  it("paints the stored theme's background before the page loads (no white flash)", () => {
    expect(windowChrome("darwin", "dark").backgroundColor).toBe("#0b0b0d")
    expect(windowChrome("linux", "light").backgroundColor).toBe(THEME_BACKGROUND.light)
  })

  it("centres the macOS traffic lights in the 44px title bar", () => {
    expect(windowChrome("darwin", "dark")).toMatchObject({
      titleBarStyle: "hidden",
      trafficLightPosition: { x: 14, y: 15 },
    })
  })

  it("overlays the Windows caption buttons at the bar's height, tinted for the theme", () => {
    const c = windowChrome("win32", "light")
    expect(c.titleBarStyle).toBe("hidden")
    expect(c.titleBarOverlay).toMatchObject({ height: 44, color: "#00000000" })
  })

  it("shows a test copy's title in the system's own title bar", () => {
    const c = testCopyChrome("dark")
    expect(c).toEqual({ backgroundColor: THEME_BACKGROUND.dark, title: "Loadpath test copy" })
  })

  it("keeps the native frame on Linux, where there is no overlay", () => {
    expect(windowChrome("linux", "dark").titleBarStyle).toBeUndefined()
  })
})

// The window paints before the page; if its colour drifts from the page's canvas, every launch
// flashes. Read the web app's ladder so the two cannot drift apart.
describe("first-paint colours", () => {
  const css = readFileSync(new URL("../../web/src/styles.css", import.meta.url), "utf8")
  const canvas = (selector: string) => {
    const start = css.indexOf(`${selector} {`)
    return /--canvas:\s*(#[0-9a-f]{6});/i.exec(css.slice(start))?.[1]
  }
  it.each([
    ["dark", '[data-theme="dark"]'],
    ["light", '[data-theme="light"]'],
  ] as const)("matches the %s canvas in apps/web/src/styles.css", (theme, selector) => {
    expect(THEME_BACKGROUND[theme]).toBe(canvas(selector))
  })
})
