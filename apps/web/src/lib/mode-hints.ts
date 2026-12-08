import type { Mode } from "../state/editor"
import { picksFaces } from "../state/editor"
import { GESTURES, wayText, type Way } from "./gestures"
import { overlayLayout, overlayRects, type RightPanel } from "./panels"
import { SCRUB_FACTOR } from "./scrub"
import { PLATFORM, type Platform } from "./shortcuts"

/*
 * The hint line: the keys that matter for what the person is doing now, in one short sentence, or
 * nothing. One ordered list, the first match wins (Excalidraw's HintViewer), and a hint is one or
 * two phrases by its type. Every key it names is a GESTURES way, as the shortcut sheet lists it.
 */

/** A gesture in progress that the hint speaks to before the mode. */
export type HintGesture = "scrubbing"

export interface HintInput {
  readonly mode: Mode
  readonly gesture: HintGesture | null
  /** A result is on screen (probing reads it). */
  readonly hasResult: boolean
}

/** "Esc to stop": a key from GESTURES and what it does, or words alone ("Click the part to probe"). */
export interface Phrase {
  readonly way: Way | null
  readonly words: string
}

export type Hint = readonly [Phrase] | readonly [Phrase, Phrase]

const says = (words: string): Phrase => ({ way: null, words })
const key = (way: Way, words: string): Phrase => ({ way, words })

const ESC = GESTURES.escape.ways[0]

/** The first rule that applies, or null for no line. */
export function hintFor(s: HintInput): Hint | null {
  if (s.gesture === "scrubbing")
    return [
      key(GESTURES.scrubFaster.ways[0], `for steps ${SCRUB_FACTOR.shift} times larger`),
      key(GESTURES.scrubFiner.ways[0], `for ${1 / SCRUB_FACTOR.alt} times finer`),
    ]
  const mode = s.mode
  if (mode.kind === "probing")
    return s.hasResult ? [says("Click the part to probe"), key(ESC, "to stop")] : null
  if (mode.kind === "editing") {
    if (mode.reference?.picking === true) return [says("Click a face or edge for the direction")]
    if (mode.patch?.picking === true) return [says("Click the face where the patch is centred")]
    if (picksFaces(mode.editor))
      return [says("Click faces to add or remove them"), key(ESC, "to cancel")]
  }
  return null
}

/** The hint as one sentence: phrases joined with a comma, the first letter capitalised. */
export function hintText(hint: Hint, platform: Platform = PLATFORM): string {
  const text = hint
    .map((p) => (p.way === null ? p.words : `${wayText(p.way, platform)} ${p.words}`))
    .join(", ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The line's widest, px: centred at the canvas's foot. */
export const HINT_MAX_WIDTH = 480

/**
 * Whether the right dock reaches under the centred line, which then says nothing. A stacked canvas
 * keeps the activity pill on the line's row, so there it always is.
 */
export function hintCovered(
  size: { readonly width: number; readonly height: number },
  right: RightPanel,
): boolean {
  if (overlayLayout(size.width) === "stacked") return true
  const column = overlayRects(size, right)[1]
  return column !== undefined && size.width / 2 + HINT_MAX_WIDTH / 2 > column.l
}
