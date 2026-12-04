import recorded from "./heights.json"
import type { GalleryEntry } from "./types"

/** The entry's padding (p-4) on both sides. */
const PADDING = 32
const DEFAULT_WIDTH = 420
const DEFAULT_HEIGHT = 200

/** How wide an entry's frame is on the index. */
export const frameWidth = (entry: Pick<GalleryEntry, "width">) =>
  (entry.width ?? DEFAULT_WIDTH) + PADDING

/**
 * How tall an entry's frame starts on the index: the height scripts/states.mjs measured last time
 * it rendered the entry (heights.json), so the frame does not jump when it loads.
 */
export const frameHeight = (id: string, heights: Readonly<Record<string, number>> = recorded) =>
  heights[id] ?? DEFAULT_HEIGHT

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * The entry's content plus anything it portals out (popovers, menus, tooltips), with a 16px
 * margin: what the runner's screenshot crops to.
 */
export function contentBox(entry: HTMLElement): Box {
  const els = [
    ...entry.querySelectorAll("*"),
    ...document.querySelectorAll("body > :not(:has(#gallery-entry)) *"),
  ]
  let l = Infinity
  let t = Infinity
  let r = -Infinity
  let b = -Infinity
  for (const el of els) {
    const x = el.getBoundingClientRect()
    if (x.width === 0 || x.height === 0 || getComputedStyle(el).visibility === "hidden") continue
    l = Math.min(l, x.left)
    t = Math.min(t, x.top)
    r = Math.max(r, x.right)
    b = Math.max(b, x.bottom)
  }
  if (l === Infinity) ({ left: l, top: t, right: r, bottom: b } = entry.getBoundingClientRect())
  const x0 = Math.max(0, Math.floor(l - 16))
  const y0 = Math.max(0, Math.floor(t - 16))
  return { x: x0, y: y0, width: Math.ceil(r + 16) - x0, height: Math.ceil(b + 16) - y0 }
}

/** How tall the entry's frame must be to show all of it, laid out at its index width. */
export function contentHeight(entry: HTMLElement, width: number): number {
  const before = entry.style.width
  entry.style.width = `${width}px`
  const box = contentBox(entry)
  entry.style.width = before
  return box.y + box.height
}
