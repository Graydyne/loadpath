import type { WindowPlace } from "./prefs.ts"
import type { UnsavedGuard } from "./unsaved.ts"
import { type PlacedWindow, followPlace } from "./window-place.ts"

/*
 * The app's one window, over its whole life. On macOS the app runs on after its window is closed,
 * and the Dock opens another: every window is made here, so each has the same close guard, saves
 * its place and tells its page about full screen. Main asks for the window when it needs it and
 * never keeps one, so nothing is left holding a window that is gone.
 */

/** What this needs of Electron's BrowserWindow. */
export interface HostedWindow extends PlacedWindow {
  isVisible(): boolean
  show(): void
  hide(): void
  close(): void
  on(event: "close", listener: (event: { preventDefault: () => void }) => void): unknown
  on(event: Parameters<PlacedWindow["on"]>[0], listener: () => void): unknown
}

export interface AppWindow<W> {
  /** The window there is now, on screen or hidden; null once it has been closed. */
  readonly current: () => W | null
  /** The window on screen: shown when hidden, made anew when it has been closed. */
  readonly open: () => W
  /** Save a change of place still waiting: a quit or a restart calls it before the app ends. */
  readonly savePlace: () => void
}

export const createAppWindow = <W extends HostedWindow>(options: {
  /** Make a window and load the page. */
  readonly create: () => W
  /** The app is quitting: every question has been answered. */
  readonly quitting: () => boolean
  /** Whether any tab is solving: closing then hides the window, and the solve goes on. */
  readonly solving: () => boolean
  readonly unsaved: UnsavedGuard
  readonly placed: (place: WindowPlace) => void
  readonly fullScreenChanged: (window: W) => void
}): AppWindow<W> => {
  const { unsaved } = options
  let opened: { readonly window: W; readonly savePlace: () => void } | null = null
  const current = () => (opened === null || opened.window.isDestroyed() ? null : opened.window)

  const make = (): W => {
    const window = options.create()
    opened = { window, savePlace: followPlace(window, options.placed) }
    // The page's title bar keeps a gap for the traffic lights, which full screen hides.
    window.on("enter-full-screen", () => options.fullScreenChanged(window))
    window.on("leave-full-screen", () => options.fullScreenChanged(window))
    window.on("close", (event) => {
      if (options.quitting()) return
      if (options.solving()) {
        event.preventDefault()
        window.hide()
        return
      }
      if (!unsaved.needsPrompt()) return
      event.preventDefault()
      // Answered: needsPrompt is false now (saved, or these changes let go), so this close goes.
      void unsaved.confirm().then((go) => {
        if (go) window.close()
      })
    })
    return window
  }

  return {
    current,
    open: () => {
      const window = current()
      if (window === null) return make()
      if (!window.isVisible()) window.show()
      return window
    },
    savePlace: () => opened?.savePlace(),
  }
}
