import { describe, expect, it } from "vitest"
import { titleBarInset } from "../src/lib/window-chrome"

// macOS draws its traffic lights over the page's title bar (apps/desktop chrome.ts), so the bar
// keeps them clear. In full screen they are gone and so is the gap (Monocode TitleBar.tsx).
describe("titleBarInset", () => {
  it("clears the traffic lights in a macOS window", () => {
    expect(titleBarInset({ platform: "darwin", fullScreen: false })).toBe(66)
  })
  it("drops the gap in full screen, where macOS hides the traffic lights", () => {
    expect(titleBarInset({ platform: "darwin", fullScreen: true })).toBe(0)
  })
  it("has no gap in a browser or on other platforms", () => {
    expect(titleBarInset({ platform: null, fullScreen: false })).toBe(0)
    expect(titleBarInset({ platform: "win32", fullScreen: false })).toBe(0)
  })
})
