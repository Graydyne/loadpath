/** Which side of its anchor a callout label sits: east/west, north/south. */
export interface Side {
  readonly x: "e" | "w"
  readonly y: "n" | "s"
}

export interface Label {
  /** Anchor on screen, px. */
  readonly x: number
  readonly y: number
  /** Label box size, px. */
  readonly w: number
  readonly h: number
  readonly visible: boolean
  /** The agent's words beside its pointer: they sit below and to the right first. */
  readonly agent?: boolean
}

export interface Rect {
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

/** Must match AgentCursorMark: the words start 15px right of the pointer and 18px below it. */
const AGENT = { east: 15, west: 6, down: 18, up: 6 } as const
const AGENT_SIDES: readonly Side[] = [
  { x: "e", y: "s" },
  { x: "e", y: "n" },
  { x: "w", y: "s" },
  { x: "w", y: "n" },
]

export function labelRect(l: Label, s: Side): Rect {
  if (l.agent === true) {
    const left = s.x === "e" ? l.x + AGENT.east : l.x - AGENT.west - l.w
    const top = s.y === "s" ? l.y + AGENT.down : l.y - AGENT.up - l.h
    return { l: left, t: top, r: left + l.w, b: top + l.h }
  }
  const left = s.x === "e" ? l.x + LEAD : l.x - LEAD - l.w
  const top = s.y === "n" ? l.y - UP : l.y + DOWN
  return { l: left, t: top, r: left + l.w, b: top + l.h }
}

const overlaps = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
const outside = (a: Rect, v: { width: number; height: number }) =>
  a.l < 0 || a.t < 0 || a.r > v.width || a.b > v.height

/** The dot (or the agent's pointer) a label hangs from. */
const dotRect = (l: Label): Rect => ({ l: l.x - 6, t: l.y - 6, r: l.x + 6, b: l.y + 6 })

/**
 * Give each label the first side (NE, NW, SE, SW; the agent's words SE first) where it covers no
 * earlier label, no other label's dot, no box in `taken` (panels) and stays in the viewport, so
 * the Max is never hidden under a singular spot or the agent's words next to it. Earlier labels
 * win: callers list the most important first. Falls back to the first side when every side is
 * taken.
 */
export function placeLabels(
  labels: readonly Label[],
  viewport: { width: number; height: number },
  taken: readonly Rect[] = [],
): Side[] {
  const placed: Rect[] = [...taken]
  const dots = labels.map((l) => (l.visible ? dotRect(l) : null))
  return labels.map((l, i) => {
    const sides = l.agent === true ? AGENT_SIDES : SIDES
    const first = sides[0] as Side
    if (!l.visible) return first
    const blocked = [...placed, ...dots.filter((d, j): d is Rect => d !== null && j !== i)]
    const side =
      sides.find((s) => {
        const r = labelRect(l, s)
        return !outside(r, viewport) && !blocked.some((p) => overlaps(p, r))
      }) ?? first
    placed.push(labelRect(l, side))
    return side
  })
}
