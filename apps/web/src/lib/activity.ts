import { authorName, commandSpec, isPerson } from "@loadpath/contracts"
import { tidyPartRefs } from "./format"
import type { Author } from "@loadpath/contracts"
import type { HistorySnapshot } from "../protocol/snapshot"
import type { ActivityEvent } from "../state/session-store"

/**
 * One activity row: a history entry from the snapshot (so undo removes it and its sentence is
 * the server's), or a session event this client saw (run outcomes, undo and redo).
 */
export type ActivityItem =
  { readonly kind: "change"; readonly entry: HistorySnapshot } | ActivityEvent

/** History entries and session events, oldest first. */
export function activityItems(
  history: readonly HistorySnapshot[],
  events: readonly ActivityEvent[],
): ActivityItem[] {
  const changes: ActivityItem[] = history.map((entry) => ({ kind: "change", entry }))
  return [...changes, ...events].toSorted((a, b) => atOf(a).localeCompare(atOf(b)))
}

export const idOf = (a: ActivityItem) => (a.kind === "change" ? a.entry.id : a.id)
export const atOf = (a: ActivityItem) => (a.kind === "change" ? a.entry.at : a.at)

export type ActivityFilter = "all" | "changes" | "agents"

/** Consecutive items by one author: an agent's burst of changes reads (and undoes) as one set. */
export interface ActivityGroup {
  readonly key: string
  readonly author: Author | null
  readonly items: readonly ActivityItem[]
  /** History ids of the group's changes, oldest first. */
  readonly changes: readonly string[]
  /** The group's changes are the newest in history, so undoing them loses nothing else. */
  readonly atTail: boolean
}

export const authorOf = (a: ActivityItem): Author | null =>
  a.kind === "change" ? a.entry.author : "by" in a ? a.by : null

const sameAuthor = (a: Author | null, b: Author | null) =>
  a?.kind === b?.kind && a?.name === b?.name

export function filterActivity(
  items: readonly ActivityItem[],
  filter: ActivityFilter,
): ActivityItem[] {
  if (filter === "changes") return items.filter((a) => a.kind === "change")
  if (filter === "agents") return items.filter((a) => authorOf(a)?.kind === "agent")
  return [...items]
}

export function groupActivity(
  items: readonly ActivityItem[],
  history: readonly HistorySnapshot[],
): ActivityGroup[] {
  const runs: { key: string; author: Author | null; items: ActivityItem[] }[] = []
  for (const it of items) {
    const author = authorOf(it)
    const last = runs.at(-1)
    if (last && sameAuthor(last.author, author)) last.items.push(it)
    else runs.push({ key: idOf(it), author, items: [it] })
  }
  const ids = history.map((h) => h.id as string)
  return runs.map((r) => {
    const changes = r.items.flatMap((i) => (i.kind === "change" ? [i.entry.id as string] : []))
    const set = new Set(changes)
    const first = changes[0]
    const atTail = first !== undefined && ids.slice(ids.indexOf(first)).every((id) => set.has(id))
    return { ...r, changes, atTail }
  })
}

/**
 * A change as a sentence with its author, for the one-line activity pill: "Claude Code set target
 * safety factor 2". The pill has no column for the author, so the name leads and the change
 * follows in the past tense the server wrote.
 */
export function bylineOf(entry: HistorySnapshot): string {
  const what = tidyPartRefs(entry.change)
  // "Set" → "set", but an acronym or a name ("STEP", "Fixed-1") keeps its case.
  const lowered = /^[A-Z][a-z]/.test(what) ? what[0]?.toLowerCase() + what.slice(1) : what
  return `${authorName(entry.author)} ${lowered}`
}

/**
 * The past tense of the catalog's leading "-ing" verbs ("adding a load" → "added a load").
 * test/activity-byline.test.ts covers every mutating command.
 */
const PAST: Readonly<Record<string, string>> = {
  adding: "added",
  assigning: "assigned",
  cancelling: "cancelled",
  changing: "changed",
  checking: "checked",
  confirming: "confirmed",
  deleting: "deleted",
  editing: "edited",
  idealising: "idealised",
  exporting: "exported",
  naming: "named",
  opening: "opened",
  pausing: "paused",
  redoing: "redid",
  refining: "refined",
  removing: "removed",
  running: "ran",
  saving: "saved",
  setting: "set",
  starting: "started",
  suppressing: "suppressed",
  undoing: "undid",
}

/** The longest sentence the activity pill shows whole. */
const PILL_CHARS = 40

/** Where a change sentence can end early and still name its value: "Added force 500 N| on …". */
const CLAUSE = / on | within | with |, | \(/g

/**
 * A change in a few words for the activity pill, naming its value as the feed does: "Claude added
 * force 500 N." The whole sentence (bylineOf) when it fits, else up to the last clause that fits,
 * else the command catalog's words ("Claude added a load."). The pill never cuts a word.
 */
export function shortByline(entry: HistorySnapshot): string {
  const full = bylineOf(entry).replace(/\.$/, "")
  const ends = [...full.matchAll(CLAUSE), { index: full.length }]
    .map((m) => m.index)
    .filter((i) => i + 1 <= PILL_CHARS)
  const end = ends.at(-1)
  if (end !== undefined) return `${full.slice(0, end)}.`
  const [verb = "", ...rest] = commandSpec(entry.cmd.cmd).doing.split(" ")
  return `${authorName(entry.author)} ${[PAST[verb] ?? verb, ...rest].join(" ")}.`
}

/** How long the latest change stays news in the activity pill before the pill fades out. */
export const PILL_SETTLE_MS = 5000

/** Who the pill's sentence is about: an agent's spark, a person, a script, or the clock for runs. */
type PillGlyph = "agent" | "person" | "script" | "history"

export interface ActivityPill {
  readonly glyph: PillGlyph
  /** Visible. Hidden, the pill is out of the at-rest layout until hovered or focused. */
  readonly shown: boolean
  /** Milliseconds until a shown pill fades on its own; null when it is held or already hidden. */
  readonly settlesIn: number | null
}

const glyphOf = (item: ActivityItem | undefined): PillGlyph => {
  const author = item ? authorOf(item) : null
  return author === null
    ? "history"
    : isPerson(author)
      ? "person"
      : author.kind === "agent"
        ? "agent"
        : "script"
}

/**
 * The pill's state: the latest item shows while it is news (younger than PILL_SETTLE_MS), while an
 * agent works, or while the feed is open; otherwise the pill fades out of the at-rest budget.
 */
export function activityPill(i: {
  readonly latest: ActivityItem | undefined
  readonly now: number
  readonly working: boolean
  readonly open: boolean
}): ActivityPill {
  const glyph = glyphOf(i.latest)
  if (i.working || i.open) return { glyph, shown: true, settlesIn: null }
  if (i.latest === undefined) return { glyph, shown: false, settlesIn: null }
  // A change newer than the clock passed in (a clock read before it arrived) is just made.
  const age = Math.max(0, i.now - Date.parse(atOf(i.latest)))
  const left = PILL_SETTLE_MS - age
  return left > 0
    ? { glyph, shown: true, settlesIn: left }
    : { glyph, shown: false, settlesIn: null }
}

/** How long activity must be quiet before a widened pill settles back to its own width. */
export const PILL_QUIET_MS = 1200

/**
 * The pill's least width: while an agent works, or within PILL_QUIET_MS of the latest change, it
 * only grows, so a shorter sentence never pulls it in under the pointer; then it is the content's.
 * `settlesIn` is when to ask again.
 */
export function pillFloor(i: {
  readonly floor: number
  readonly natural: number
  readonly working: boolean
  readonly quietFor: number
}): { readonly floor: number; readonly settlesIn: number | null } {
  if (i.working) return { floor: Math.max(i.floor, i.natural), settlesIn: null }
  const left = PILL_QUIET_MS - i.quietFor
  return left > 0 && i.floor > i.natural
    ? { floor: i.floor, settlesIn: left }
    : { floor: i.natural, settlesIn: null }
}
