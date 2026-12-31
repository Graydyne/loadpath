import { EventEmitter } from "node:events"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { createAppWindow } from "../src/app-window.ts"
import type { WindowPlace } from "../src/prefs.ts"

/** A window as Electron's behaves here: close asks its listeners, then the window is gone. */
class FakeWindow extends EventEmitter {
  bounds = { x: 0, y: 38, width: 756, height: 870 }
  visible = true
  destroyed = false
  isDestroyed = () => this.destroyed
  isVisible = () => this.visible
  isFullScreen = () => false
  isMaximized = () => false
  getNormalBounds = () => this.bounds
  show = () => void (this.visible = true)
  hide = () => void (this.visible = false)
  close = () => {
    let prevented = false
    this.emit("close", { preventDefault: () => (prevented = true) })
    if (!prevented) this.destroyed = true
  }
}

const setup = () => {
  const state = { quitting: false, solving: false, unsaved: false, answer: true }
  const asked: number[] = []
  const places: WindowPlace[] = []
  const fullScreen: FakeWindow[] = []
  const app = createAppWindow({
    create: () => new FakeWindow(),
    quitting: () => state.quitting,
    solving: () => state.solving,
    unsaved: {
      needsPrompt: () => state.unsaved,
      confirm: async () => {
        asked.push(1)
        if (state.answer) state.unsaved = false
        return state.answer
      },
    },
    placed: (place) => places.push(place),
    fullScreenChanged: (window) => fullScreen.push(window),
  })
  return { app, state, asked, places, fullScreen }
}

/** Close the window with nothing to lose, then open it again as a press on the Dock icon does. */
const reopened = (t: ReturnType<typeof setup>) => {
  const first = t.app.open()
  first.close()
  expect(t.app.current()).toBeNull()
  const second = t.app.open()
  expect(second).not.toBe(first)
  return second
}

describe("the app's window", () => {
  // The window the Dock reopened was made without the first one's listeners: closing it lost
  // unsaved changes with no question, and a solve in it could not outlive it.
  it("asks about unsaved changes when a reopened window closes, and stays on Cancel", async () => {
    const t = setup()
    const window = reopened(t)
    t.state.unsaved = true
    t.state.answer = false
    window.close()
    await vi.waitFor(() => expect(t.asked).toHaveLength(1))
    expect(t.app.current()).toBe(window)
    t.state.answer = true
    window.close()
    await vi.waitFor(() => expect(t.app.current()).toBeNull())
    expect(t.asked).toHaveLength(2)
  })

  it("hides a reopened window closed during a solve, and the Dock shows the same one", () => {
    const t = setup()
    const window = reopened(t)
    t.state.solving = true
    window.close()
    expect(window.visible).toBe(false)
    expect(t.app.open()).toBe(window)
    expect(window.visible).toBe(true)
  })

  it("keeps a reopened window's place and tells its own page about full screen", () => {
    const t = setup()
    const window = reopened(t)
    window.bounds = { x: 40, y: 60, width: 900, height: 700 }
    window.emit("move")
    t.app.savePlace()
    expect(t.places).toEqual([{ x: 40, y: 60, width: 900, height: 700, state: "normal" }])
    window.emit("enter-full-screen")
    expect(t.fullScreen).toEqual([window])
  })

  it("closes at once when the app is quitting: every question has been answered", () => {
    const t = setup()
    const window = t.app.open()
    Object.assign(t.state, { quitting: true, solving: true, unsaved: true })
    window.close()
    expect(t.app.current()).toBeNull()
    expect(t.asked).toEqual([])
  })

  it("is made in one place, so no window can go without its guard", () => {
    const src = join(import.meta.dirname, "../src")
    const text = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .map((f) => readFileSync(join(src, f), "utf8"))
      .join("\n")
    // window.ts makes the app's window and pdf.ts the hidden one that prints.
    expect(text.match(/new BrowserWindow\(/g)).toHaveLength(2)
    expect(text.match(/\bcreateMainWindow\(/g)).toHaveLength(1)
    expect(text).toMatch(/createAppWindow\(\{\s*create: \(\) => createMainWindow\(/)
  })
})
