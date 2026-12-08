import {
  type Author,
  AuthorSchema,
  type LoadpathError,
  type MarkupChange,
  type MarkupId,
  MarkupIdSchema,
  MarkupReplySnapshotSchema,
  type MarkupSnapshot,
  MarkupStateSchema,
  commandText,
  decodeOrError,
  loadpathError,
  makeMarkupId,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import {
  type FollowContext,
  type PlaceContext,
  StoredAnchorSchema,
  followAnchors,
  placeAnchor,
} from "./markup-anchor"

/*
 * The review notes beside a study: a book of notes, the changes the markup commands make to it,
 * and its file (`<study>.loadpath.markups.json`). Nothing here touches a Study: notes are never
 * part of it, its history or its undo stack. Each note keeps what it was put on (markup-anchor.ts)
 * and is placed on the part as it is now only when someone reads it.
 */

const StoredMarkupSchema = Schema.Struct({
  id: MarkupIdSchema,
  text: Schema.String,
  author: AuthorSchema,
  at: Schema.String,
  state: MarkupStateSchema,
  replies: Schema.Array(MarkupReplySnapshotSchema),
  anchor: StoredAnchorSchema,
})
export type StoredMarkup = typeof StoredMarkupSchema.Type

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** Every note, in the order added, and the last note number used (ids are never reused). */
export interface MarkupBook {
  readonly last: number
  readonly markups: readonly StoredMarkup[]
}

export const emptyBook: MarkupBook = { last: 0, markups: [] }

// ---------------------------------------------------------------------------------------------
// Changes

/** A change to the book: the book after it, the note it changed, and what happened in words. */
export interface BookChange {
  readonly book: MarkupBook
  readonly markup: StoredMarkup
  /** "Added a note on the right hole in the base: “M8 fits?”", without its author or its id. */
  readonly change: string
}

/** Who did it and when, for every change. */
export interface Stamp {
  readonly author: Author
  readonly at: string
}

const notFound = (book: MarkupBook, id: MarkupId): LoadpathError =>
  loadpathError(
    "MarkupNotFound",
    `There is no review note "${id}".`,
    book.markups.length === 0
      ? `There are no notes yet; add one with ${commandText({ cmd: "markup.add", text: "…", on: "hole1" })}.`
      : `Use one of: ${book.markups.map((m) => m.id).join(", ")} (${commandText({ cmd: "markup.list" })} shows them).`,
  )

const STATE_WORDS = { open: "open", resolved: "resolved", rejected: "rejected" } as const

const wrongState = (markup: StoredMarkup, wanted: string, fix: string): LoadpathError =>
  loadpathError(
    "InvalidCommand",
    `${markup.id} is ${STATE_WORDS[markup.state.status]}${markup.state.status === "open" ? "" : ` (by ${markup.state.by.name})`}, so it cannot be ${wanted}.`,
    fix,
  )

const reopenFirst = (id: MarkupId) =>
  `To change what was decided, reopen it first: ${commandText({ cmd: "markup.reopen", id })}.`

const replace = (book: MarkupBook, markup: StoredMarkup): MarkupBook => ({
  ...book,
  markups: book.markups.map((m) => (m.id === markup.id ? markup : m)),
})

/** A note in a change label, by what it is on: people read these, and ids mean nothing to them. */
const theNote = (markup: StoredMarkup): string => `the note on ${markup.anchor.was}`

const quote = (text: string): string => {
  const line = text.replace(/\s+/g, " ")
  return `“${line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line}”`
}

/** Apply one markup command. Adding needs the study and results (`place`) to tie the note. */
export const changeBook = (
  book: MarkupBook,
  command: MarkupChange,
  stamp: Stamp,
  place: PlaceContext,
): Result.Result<BookChange, LoadpathError> => {
  if (command.cmd === "markup.add")
    return Result.map(placeAnchor(command.on, place), (anchor) => {
      const markup: StoredMarkup = {
        id: makeMarkupId(book.last + 1),
        text: command.text,
        author: stamp.author,
        at: stamp.at,
        state: { status: "open" },
        replies: [],
        anchor,
      }
      return {
        book: { last: book.last + 1, markups: [...book.markups, markup] },
        markup,
        change: `Added a note on ${anchor.was}: ${quote(command.text)}`,
      }
    })
  const markup = book.markups.find((m) => m.id === command.id)
  if (markup === undefined) return Result.fail(notFound(book, command.id))
  const changed = (next: StoredMarkup, change: string): Result.Result<BookChange, LoadpathError> =>
    Result.succeed({ book: replace(book, next), markup: next, change })
  const decided = { by: stamp.author, at: stamp.at }
  switch (command.cmd) {
    case "markup.reply":
      return changed(
        { ...markup, replies: [...markup.replies, { ...stamp, text: command.text }] },
        `Replied to ${theNote(markup)}: ${quote(command.text)}`,
      )
    case "markup.resolve":
      return markup.state.status === "open"
        ? changed(
            { ...markup, state: { status: "resolved", ...decided } },
            `Resolved ${theNote(markup)}`,
          )
        : Result.fail(wrongState(markup, "resolved", reopenFirst(markup.id)))
    case "markup.reject":
      return markup.state.status === "open"
        ? changed(
            { ...markup, state: { status: "rejected", ...decided, reason: command.reason } },
            `Rejected ${theNote(markup)}: ${quote(command.reason)}`,
          )
        : Result.fail(wrongState(markup, "rejected", reopenFirst(markup.id)))
    case "markup.reopen":
      return markup.state.status === "open"
        ? Result.fail(
            wrongState(
              markup,
              "reopened",
              `Nothing to do: it is open. Resolve it with ${commandText({ cmd: "markup.resolve", id: markup.id })}.`,
            ),
          )
        : changed({ ...markup, state: { status: "open" } }, `Reopened ${theNote(markup)}`)
  }
}

// ---------------------------------------------------------------------------------------------
// Reading

const number = (id: MarkupId): number => Number(id.slice("note-".length))

/** Every note as clients see it, placed on the part as it is now: open first, oldest first. */
export const markupSnapshots = (
  book: MarkupBook,
  ctx: FollowContext,
): readonly MarkupSnapshot[] => {
  const ordered = book.markups.toSorted(
    (a, b) =>
      Number(a.state.status !== "open") - Number(b.state.status !== "open") ||
      number(a.id) - number(b.id),
  )
  const anchors = followAnchors(
    ordered.map((m) => m.anchor),
    ctx,
  )
  return ordered.map((m, i) => {
    const anchor = anchors[i]
    if (anchor === undefined) throw new Error(`no anchor for ${m.id}`)
    return {
      id: m.id,
      text: m.text,
      author: m.author,
      at: m.at,
      state: m.state,
      replies: m.replies,
      anchor,
    }
  })
}

// ---------------------------------------------------------------------------------------------
// File

export const MARKUPS_FORMAT = "loadpath.markups"
export const MARKUPS_FORMAT_VERSION = 1

/** The notes file beside `<name>.loadpath.json`: `<name>.loadpath.markups.json`. */
export const markupsPathOf = (studyPath: string): string =>
  `${studyPath.replace(/\.loadpath\.json$/i, "").replace(/\.json$/i, "")}.loadpath.markups.json`

const MarkupFileSchema = Schema.Struct({
  format: Schema.Literal(MARKUPS_FORMAT),
  version: Schema.Literal(MARKUPS_FORMAT_VERSION),
  last: Count,
  markups: Schema.Array(StoredMarkupSchema),
})

/** The file's text: 2-space JSON, notes in the order added, so diffs read well. */
export const serializeBook = (book: MarkupBook): string =>
  `${JSON.stringify(
    Schema.encodeSync(MarkupFileSchema)({
      format: MARKUPS_FORMAT,
      version: MARKUPS_FORMAT_VERSION,
      last: book.last,
      markups: book.markups,
    }),
    null,
    2,
  )}\n`

const unreadable = (path: string, why: string): LoadpathError =>
  loadpathError(
    "StudyFileInvalid",
    `The review notes file ${path} could not be read: ${why}`,
    "Fix the file by hand, or move it aside to start the notes afresh; the study itself is unaffected.",
  )

/** Read a notes file, refusing one that is not one (named by its path). */
export const parseBook = (text: string, path: string): Result.Result<MarkupBook, LoadpathError> => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    return Result.fail(
      unreadable(path, `not valid JSON (${e instanceof Error ? e.message : String(e)}).`),
    )
  }
  return Result.map(
    decodeOrError(MarkupFileSchema, json, { what: path, code: "StudyFileInvalid" }),
    (file) => ({
      last: Math.max(file.last, ...file.markups.map((m) => number(m.id))),
      markups: file.markups,
    }),
  )
}
