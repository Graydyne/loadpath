import { create } from "zustand"
import type { Orbit } from "./camera-focus"

/*
 * Previous View: the last ten places the camera was before it moved, newest last, as SolidWorks
 * keeps them ("You can undo the last 10 view changes"). A requested view change (a standard
 * view, fit, Normal To, a focus) and every mouse gesture push the pose it leaves; Previous View
 * pops one and goes back there without pushing, so pressing it again keeps going back.
 */

/** How many views Previous View can step back through. */
export const VIEW_HISTORY_LIMIT = 10

/** Poses closer than this (direction, target as a fraction of nothing, zoom ratio) are one view. */
const SAME = 1e-4

const samePose = (a: Orbit, b: Orbit): boolean =>
  a.dir.every((x, i) => Math.abs(x - (b.dir[i] ?? 0)) < SAME) &&
  a.target.every((x, i) => Math.abs(x - (b.target[i] ?? 0)) < SAME * Math.max(1, Math.abs(x))) &&
  Math.abs(a.zoom / b.zoom - 1) < SAME

/** `past` with `left` added as the newest, at most VIEW_HISTORY_LIMIT, one entry per pose. */
export function pushView(past: readonly Orbit[], left: Orbit): readonly Orbit[] {
  const last = past.at(-1)
  if (last !== undefined && samePose(last, left)) return past
  return [...past, left].slice(-VIEW_HISTORY_LIMIT)
}

/** The newest view to go back to and what stays; null when there is none. */
export function popView(
  past: readonly Orbit[],
): { readonly to: Orbit; readonly past: readonly Orbit[] } | null {
  const to = past.at(-1)
  return to === undefined ? null : { to, past: past.slice(0, -1) }
}

interface ViewHistory {
  readonly past: readonly Orbit[]
  readonly push: (left: Orbit) => void
  /** The view to go back to, taken off the list; null when there is none. */
  readonly pop: () => Orbit | null
  readonly clear: () => void
}

/** The camera's Previous View list: UI only, forgotten with the part it was taken on. */
export const useViewHistory = create<ViewHistory>()((set, get) => ({
  past: [],
  push: (left) => set({ past: pushView(get().past, left) }),
  pop: () => {
    const popped = popView(get().past)
    if (popped === null) return null
    set({ past: popped.past })
    return popped.to
  },
  clear: () => set({ past: [] }),
}))
