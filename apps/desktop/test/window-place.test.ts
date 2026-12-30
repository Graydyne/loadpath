import { EventEmitter } from "node:events"
import { MIN_WINDOW } from "@loadpath/contracts/desktop"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WindowPlace } from "../src/prefs.ts"
import { followPlace, placeWindow } from "../src/window-place.ts"

const screen = (x: number, y: number, width: number, height: number) => ({
  workArea: { x, y, width, height },
})
/** A 14-inch MacBook, menu bar and Dock taken off, and a monitor to its right. */
const LAPTOP = screen(0, 38, 1512, 870)
const MONITOR = screen(1512, 0, 2560, 1415)

const at = (
  x: number,
  y: number,
  width: number,
  height: number,
  state: WindowPlace["state"] = "normal",
): WindowPlace => ({ x, y, width, height, state })

describe("placeWindow", () => {
  it("opens a first launch at 1440 x 900, where the system puts it", () => {
    expect(placeWindow(null, [LAPTOP])).toEqual({
      bounds: { width: 1440, height: 900 },
      state: "normal",
    })
  })

  it("opens half a laptop screen as it was", () => {
    expect(placeWindow(at(756, 38, 756, 870), [LAPTOP])).toEqual({
      bounds: { x: 756, y: 38, width: 756, height: 870 },
      state: "normal",
    })
  })

  it("opens on the second monitor, or across both, as it was", () => {
    expect(placeWindow(at(1600, 100, 1200, 900), [LAPTOP, MONITOR]).bounds).toEqual({
      x: 1600,
      y: 100,
      width: 1200,
      height: 900,
    })
    expect(placeWindow(at(1000, 100, 1200, 700), [LAPTOP, MONITOR]).bounds.x).toBe(1000)
  })

  it("centres on the main display when its monitor is unplugged", () => {
    expect(placeWindow(at(2000, 100, 1200, 800), [LAPTOP]).bounds).toEqual({
      x: 156,
      y: 73,
      width: 1200,
      height: 800,
    })
  })

  it("shrinks to a display whose resolution dropped", () => {
    expect(placeWindow(at(0, 38, 1512, 870), [screen(0, 38, 1280, 740)]).bounds).toEqual({
      x: 0,
      y: 38,
      width: 1280,
      height: 740,
    })
  })

  it("moves a window that is partly off its display back onto it", () => {
    expect(placeWindow(at(1100, 500, 800, 700), [LAPTOP]).bounds).toEqual({
      x: 712,
      y: 208,
      width: 800,
      height: 700,
    })
    // Its title bar above the top of the screen could not be dragged back.
    expect(placeWindow(at(-300, -200, 800, 700), [LAPTOP]).bounds).toEqual({
      x: 0,
      y: 38,
      width: 800,
      height: 700,
    })
  })

  it("picks the display that shows most of a window partly off both", () => {
    const { bounds } = placeWindow(at(1400, 900, 900, 700), [LAPTOP, MONITOR])
    expect(bounds).toEqual({ x: 1512, y: 715, width: 900, height: 700 })
  })

  it("keeps the bounds a zoomed or full-screen window goes back to", () => {
    for (const state of ["zoomed", "fullScreen"] as const)
      expect(placeWindow(at(100, 100, 800, 700, state), [LAPTOP])).toEqual({
        bounds: { x: 100, y: 100, width: 800, height: 700 },
        state,
      })
    // Its monitor is gone: still zoomed, on the display there is.
    expect(placeWindow(at(2000, 100, 800, 700, "zoomed"), [LAPTOP]).state).toBe("zoomed")
  })

  it("never opens smaller than the smallest window", () => {
    const { bounds } = placeWindow(at(100, 100, 200, 100), [LAPTOP])
    expect(bounds).toMatchObject({ width: MIN_WINDOW.width, height: MIN_WINDOW.height })
    // Not even on a display smaller than that: its top left corner stays reachable.
    expect(placeWindow(at(5, 5, 900, 700), [screen(0, 0, 640, 480)]).bounds).toEqual({
      x: 0,
      y: 0,
      ...MIN_WINDOW,
    })
  })
})

class FakeWindow extends EventEmitter {
  bounds = { x: 0, y: 38, width: 756, height: 870 }
  fullScreen = false
  maximized = false
  destroyed = false
  isDestroyed = () => this.destroyed
  isFullScreen = () => this.fullScreen
  isMaximized = () => this.maximized
  getNormalBounds = () => this.bounds
}

const follow = () => {
  const window = new FakeWindow()
  const saved: WindowPlace[] = []
  return { window, saved, flush: followPlace(window, (place) => saved.push(place)) }
}

describe("followPlace", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it("saves once when a drag has ended", () => {
    const { window, saved } = follow()
    for (let x = 1; x <= 50; x++) {
      window.bounds = { ...window.bounds, x }
      window.emit("move")
    }
    expect(saved).toEqual([])
    vi.runAllTimers()
    expect(saved).toEqual([at(50, 38, 756, 870)])
  })

  it("saves zoom and full screen with the bounds to go back to", () => {
    const { window, saved } = follow()
    window.maximized = true
    window.emit("maximize")
    vi.runAllTimers()
    window.fullScreen = true
    window.emit("enter-full-screen")
    vi.runAllTimers()
    expect(saved.map((s) => s.state)).toEqual(["zoomed", "fullScreen"])
  })

  it("saves a change still waiting when the window closes or the app restarts", () => {
    const { window, saved, flush } = follow()
    window.emit("resize")
    window.emit("close")
    expect(saved).toHaveLength(1)
    window.emit("resize")
    flush()
    expect(saved).toHaveLength(2)
    // Nothing changed since: nothing to save, and no timer left behind.
    flush()
    vi.runAllTimers()
    expect(saved).toHaveLength(2)
  })

  it("asks nothing of a window that is gone", () => {
    const { window, saved } = follow()
    window.emit("move")
    window.destroyed = true
    vi.runAllTimers()
    expect(saved).toEqual([])
  })
})
