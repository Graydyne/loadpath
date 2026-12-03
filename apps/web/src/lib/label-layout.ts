/** Which side of its anchor a callout label sits: east/west, north/south. */
export interface Side {
  readonly x: "e" | "w"
  readonly y: "n" | "s"
}

interface Label {
  /** Anchor on screen, px. */
  readonly x: number
  readonly y: number
  /** Label box size, px. */
  readonly w: number
  readonly h: number
  readonly visible: boolean
}

interface Rect {
  readonly l: number
  readonly t: number
  readonly r: number
  readonly b: number
}

/** Must match the callout markup: the leader runs 20px across; the box starts 36px up or 10px down. */
const LEAD = 20
const UP = 36
const DOWN = 10
const SIDES: readonly Side[] = [
  { x: "e", y: "n" },
  { x: "w", y: "n" },
  { x: "e", y: "s" },
  { x: "w", y: "s" },
]

export function labelRect(l: Label, s: Side): Rect {
  const left = s.x === "e" ? l.x + LEAD : l.x - LEAD - l.w
  const top = s.y === "n" ? l.y - UP : l.y + DOWN
  return { l: left, t: top, r: left + l.w, b: top + l.h }
}

const overlaps = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
const outside = (a: Rect, v: { width: number; height: number }) =>
  a.l < 0 || a.t < 0 || a.r > v.width || a.b > v.height

/**
 * Give each label the first side (NE, NW, SE, SW) where it covers no earlier label and stays in
 * the viewport, so the Max is never hidden under a singular spot next to it. Earlier labels win:
 * callers list the most important first. Falls back to NE when every side is taken.
 */
export function placeLabels(
  labels: readonly Label[],
  viewport: { width: number; height: number },
): Side[] {
  const placed: Rect[] = []
  return labels.map((l) => {
    if (!l.visible) return SIDES[0] as Side
    const side =
      SIDES.find((s) => {
        const r = labelRect(l, s)
        return !outside(r, viewport) && !placed.some((p) => overlaps(p, r))
      }) ?? (SIDES[0] as Side)
    placed.push(labelRect(l, side))
    return side
  })
}
