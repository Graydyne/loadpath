import type { FaceId } from "@loadpath/contracts"

/*
 * Click again to reach what is behind: a plain click selects the nearest face under the pointer;
 * another plain click at the same spot, while that face is still the whole selection, selects the
 * next face along the line of sight, round to the nearest again. Select Other, by clicking.
 */

/** Clicks closer than this (px) count as the same spot. */
export const SAME_SPOT_PX = 4

/** The last plain click: where it was, the faces under it (nearest first), which it selected. */
export interface ClickCycle {
  readonly x: number
  readonly y: number
  readonly faces: readonly FaceId[]
  readonly at: number
}

const sameFaces = (a: readonly FaceId[], b: readonly FaceId[]) =>
  a.length === b.length && a.every((f, i) => f === b[i])

/**
 * The face a plain click at (x, y) selects, and the cycle to remember for the next. `faces` is
 * every face under the pointer, nearest first (never empty); `selected` the selection now.
 */
export function cycleClick(
  last: ClickCycle | null,
  click: { readonly x: number; readonly y: number; readonly faces: readonly FaceId[] },
  selected: readonly FaceId[],
): ClickCycle {
  const again =
    last !== null &&
    Math.hypot(click.x - last.x, click.y - last.y) <= SAME_SPOT_PX &&
    sameFaces(last.faces, click.faces) &&
    selected.length === 1 &&
    selected[0] === last.faces[last.at]
  const at = again ? (last.at + 1) % click.faces.length : 0
  return { ...click, at }
}
