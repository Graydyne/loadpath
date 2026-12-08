/*
 * File and set names differ at their end (the revision, the date, the last segment), so they give
 * way in the middle: "SUP-4471-02_Mou…Bracket_revC.step". Item names ("Force-1") keep the usual
 * end truncation. MiddleName (components/common) draws the split; this decides it.
 */

/** Below this many characters a name is short enough to end-truncate like any word. */
const SHORT = 20
/** The tail aims for this many characters: enough to tell two files apart. */
const TAIL_MIN = 12
const TAIL_MAX = 24
const BREAK = /[-_. ]/

export interface MiddleSplit {
  /** Gives way, with an ellipsis at its end. */
  readonly head: string
  /** Stays whole; empty when the name is short. */
  readonly tail: string
}

/** Where a name gives way: the tail starts at a word where it can, never inside a character. */
export function splitForMiddle(name: string): MiddleSplit {
  const chars = Array.from(name)
  if (chars.length < SHORT) return { head: name, tail: "" }
  // Each place a word starts, from the end: the first one that leaves a long enough tail.
  for (let i = chars.length - TAIL_MIN; i > 0; i--) {
    const tail = chars.length - i
    if (tail > TAIL_MAX) break
    if (BREAK.test(chars[i - 1] ?? "") && !BREAK.test(chars[i] ?? ""))
      return { head: chars.slice(0, i).join(""), tail: chars.slice(i).join("") }
  }
  const at = chars.length - TAIL_MIN
  return { head: chars.slice(0, at).join(""), tail: chars.slice(at).join("") }
}

const FILE = /\.[a-z][a-z0-9]{1,7}$/i
const DOTTED = /^[\w-]+(?:\.[\w-]+)+$/

/** A part or study file name, or a dotted set name: the names that truncate in the middle. */
export const isFileOrSetName = (text: string): boolean => FILE.test(text) || DOTTED.test(text)
