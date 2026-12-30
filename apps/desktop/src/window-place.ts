import { MIN_WINDOW } from "@loadpath/contracts/desktop"
import type { Rectangle } from "electron"
import type { WindowPlace } from "./prefs.ts"

/*
 * Where the window opens: where it was, moved and shrunk only as far as today's screens need. The
 * rule is one pure function of what was saved and the displays there are (window-place.test.ts).
 */

/** The part of a display windows may use: without the menu bar and the Dock. */
export interface Screen {
  readonly workArea: Rectangle
}

/** A window's opening bounds; without x and y the system centres it on the main display. */
export interface Placement {
  readonly bounds: Pick<Rectangle, "width" | "height"> & Partial<Rectangle>
  readonly state: WindowPlace["state"]
}

const FIRST_LAUNCH: Placement = { bounds: { width: 1440, height: 900 }, state: "normal" }

const shared = (a: Rectangle, b: Rectangle): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))

const between = (low: number, value: number, high: number) =>
  Math.max(low, Math.min(value, Math.max(low, high)))

/**
 * The bounds and state to open with. `screens` has the main display first. A window wholly on
 * screen, across two displays too, opens exactly where it was; one partly off is moved onto the
 * display that shows most of it; one whose display is gone is centred on the main one.
 */
export function placeWindow(
  saved: WindowPlace | null,
  screens: readonly [Screen, ...Screen[]],
): Placement {
  if (saved === null) return FIRST_LAUNCH
  const was: Rectangle = {
    x: saved.x,
    y: saved.y,
    width: Math.max(MIN_WINDOW.width, saved.width),
    height: Math.max(MIN_WINDOW.height, saved.height),
  }
  const seen = screens.map(({ workArea }) => ({ area: workArea, share: shared(was, workArea) }))
  const total = seen.reduce((sum, s) => sum + s.share, 0)
  if (total >= was.width * was.height) return { bounds: was, state: saved.state }
  const home = seen.reduce((best, s) => (s.share > best.share ? s : best))
  const { area } = home
  const width = between(MIN_WINDOW.width, was.width, area.width)
  const height = between(MIN_WINDOW.height, was.height, area.height)
  const at =
    home.share === 0
      ? {
          x: area.x + Math.max(0, Math.round((area.width - width) / 2)),
          y: area.y + Math.max(0, Math.round((area.height - height) / 2)),
        }
      : {
          x: between(area.x, was.x, area.x + area.width - width),
          y: between(area.y, was.y, area.y + area.height - height),
        }
  return { bounds: { ...at, width, height }, state: saved.state }
}

/** What following a window's place needs of Electron's BrowserWindow. */
export interface PlacedWindow {
  isDestroyed(): boolean
  isFullScreen(): boolean
  isMaximized(): boolean
  getNormalBounds(): Rectangle
  on(event: (typeof PLACE_EVENTS)[number] | "close", listener: () => void): unknown
}

/** Everything that changes where the window is. */
const PLACE_EVENTS = [
  "resize",
  "move",
  "maximize",
  "unmaximize",
  "enter-full-screen",
  "leave-full-screen",
] as const

/** A drag reports every pixel: the place is saved once it has been still this long. */
const STILL_MS = 400

const placeOf = (window: PlacedWindow): WindowPlace => {
  const { x, y, width, height } = window.getNormalBounds()
  return {
    x,
    y,
    width,
    height,
    state: window.isFullScreen() ? "fullScreen" : window.isMaximized() ? "zoomed" : "normal",
  }
}

/**
 * Save the window's place when it changes, and at once when it closes. The returned function
 * saves a change still waiting: a quit or a restart to update calls it before the app ends.
 */
export function followPlace(window: PlacedWindow, save: (place: WindowPlace) => void): () => void {
  let waiting: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (waiting === null) return
    clearTimeout(waiting)
    waiting = null
    if (!window.isDestroyed()) save(placeOf(window))
  }
  for (const event of PLACE_EVENTS)
    window.on(event, () => {
      if (waiting !== null) clearTimeout(waiting)
      waiting = setTimeout(flush, STILL_MS)
    })
  window.on("close", flush)
  return flush
}
