import { type Author, authorName } from "./results"

/*
 * Undo and redo in words, for every client: the app's menus, palette and activity feed, and the
 * agent's history_undo reply. A person and an agent share one history, so a silent ⌘Z could take
 * back the agent's work unnoticed; the label names the change and, when it is someone else's,
 * whose it is.
 */

/** One change of a history step, as the label names it. */
export interface StepChange {
  readonly author: Author
  /** What the change did, without its author: "Added force 500 N on the top of the base, −Z". */
  readonly change: string
}

export type HistoryDirection = "undo" | "redo"

const sameAuthor = (a: Author, b: Author) => a.kind === b.kind && a.name === b.name

/** "Added …" → "added …", but an acronym ("STEP") keeps its case. */
const lowerFirst = (s: string): string =>
  /^[A-Z][a-z]/.test(s) ? s[0]?.toLowerCase() + s.slice(1) : s

const CHANGES = (n: number) => (n === 1 ? "1 more change" : `${n} more changes`)

/**
 * A step's changes in words: the newest change, and how many came with it ("removed the force on the
 * top of the base and 2 more changes"), then the authors other than `me` in brackets ("(Claude)"). Null for none.
 */
export const stepWords = (changes: readonly StepChange[], me: Author): string | null => {
  const newest = changes.at(-1)
  if (newest === undefined) return null
  const what = lowerFirst(newest.change.replace(/\.$/, ""))
  const more = changes.length > 1 ? ` and ${CHANGES(changes.length - 1)}` : ""
  const others = [
    ...new Set(changes.filter((c) => !sameAuthor(c.author, me)).map((c) => authorName(c.author))),
  ]
  return `${what}${more}${others.length === 0 ? "" : ` (${others.join(", ")})`}`
}

/**
 * What Undo or Redo will do, as its menu item, palette row and tooltip say it: "Undo added force
 * 500 N on the top of the base, −Z (Claude)". Plain "Undo" or "Redo" when there is nothing to move.
 * `changes` is the snapshot's `undoNext` or `redoNext`, oldest first.
 */
export const historyLabel = (
  direction: HistoryDirection,
  changes: readonly StepChange[] | null,
  me: Author,
): string => {
  const verb = direction === "undo" ? "Undo" : "Redo"
  const words = changes === null ? null : stepWords(changes, me)
  return words === null ? verb : `${verb} ${words}`
}

/**
 * The same, after the fact, for the activity feed: "You undid Claude's change: added force 500 N
 * on …". The change follows a colon, so its own past tense reads as a quote, not as a second verb.
 * One other author owns the changes ("Claude's"); several are named in a bracket.
 */
export const historyMoveSentence = (
  direction: HistoryDirection,
  changes: readonly StepChange[],
  by: Author,
): string => {
  const verb = direction === "undo" ? "undid" : "redid"
  const newest = changes.at(-1)
  if (newest === undefined) return `${authorName(by)} ${verb} a change`
  const others = [
    ...new Set(changes.filter((c) => !sameAuthor(c.author, by)).map((c) => authorName(c.author))),
  ]
  const [owner] = others
  const whose = others.length === 1 && owner !== undefined ? `${owner}'s ` : ""
  const what = lowerFirst(newest.change.replace(/\.$/, ""))
  const count =
    changes.length === 1
      ? `${whose === "" ? "a " : whose}change`
      : `${whose}${changes.length} changes`
  const more = changes.length > 1 ? ` and ${changes.length - 1} more` : ""
  const bracket = others.length > 1 ? ` (${others.join(", ")})` : ""
  return `${authorName(by)} ${verb} ${count}: ${what}${more}${bracket}`
}
