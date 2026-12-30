import type { Rect } from "./label-layout"

/*
 * Where the part goes on a canvas its panels half cover (a window on half a laptop screen): the
 * largest clear box between them. Pure arithmetic in canvas px; CameraRig frames the part in it.
 */

interface Size {
  readonly width: number
  readonly height: number
}

const overlaps = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

/** Smaller than any box, to start comparing from. */
const NOTHING: Rect = { l: 0, t: 0, r: 0, b: 0 }

const uncovered = (size: Size): Rect => ({ l: 0, t: 0, r: size.width, b: size.height })

/** A box this close to the roomiest is as good for the part, so the larger of them wins. */
const CLOSE_ENOUGH = 0.85

const shortSide = (box: Rect) => Math.min(box.r - box.l, box.b - box.t)
const area = (box: Rect) => (box.r - box.l) * (box.b - box.t)

/** Where a box may start or end along one side of the canvas: its ends and the panels' edges. */
const edges = (end: number, at: readonly number[]) =>
  [...new Set([0, end, ...at])].filter((x) => x >= 0 && x <= end)

/** The box clear of every `taken` one where the part can be drawn large, and near the middle. */
export function viewRoom(size: Size, taken: readonly Rect[]): Rect {
  const xs = edges(
    size.width,
    taken.flatMap((t) => [t.l, t.r]),
  )
  const ys = edges(
    size.height,
    taken.flatMap((t) => [t.t, t.b]),
  )
  const clear = xs
    .flatMap((l) => xs.filter((r) => r > l).map((r) => ({ l, r })))
    .flatMap(({ l, r }) =>
      ys.flatMap((t) => ys.filter((b) => b > t).map((b): Rect => ({ l, t, r, b }))),
    )
    .filter((box) => !taken.some((x) => overlaps(box, x)))
  const roomiest = Math.max(0, ...clear.map(shortSide))
  return clear
    .filter((box) => shortSide(box) >= roomiest * CLOSE_ENOUGH)
    .reduce(
      (best, box) => (area(box) > area(best) ? box : best),
      clear.length === 0 ? uncovered(size) : NOTHING,
    )
}

/** How to frame the part: the px its sphere may fill, and how far the picture shifts to sit there. */
export interface Framing {
  readonly side: number
  readonly shift: readonly [number, number]
}

/** The part centred in `room`, or in the whole canvas when `room` is null. */
export const framing = (size: Size, room: Rect | null): Framing => {
  if (room === null) return { side: Math.min(size.width, size.height), shift: [0, 0] }
  return {
    side: Math.min(room.r - room.l, room.b - room.t),
    shift: [(room.l + room.r - size.width) / 2, (room.t + room.b - size.height) / 2],
  }
}
