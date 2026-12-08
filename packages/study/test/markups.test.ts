import {
  type Command,
  type MarkupChange,
  type ResultSpot,
  decodeCommand,
} from "@loadpath/contracts"
import type { PlainText } from "@loadpath/text"
import { Result } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  type MarkupBook,
  type PlaceContext,
  type Study,
  changeBook,
  emptyBook,
  importGeometry,
  markupSnapshots,
  markupsPathOf,
  parseBook,
  serializeBook,
} from "../src"
import { agent, bracket, human } from "./fixtures"
import { apply, bracketStudy, expectFailure } from "./helpers"

/*
 * Review notes at the study module's boundary: the changes markup commands make to the book, the
 * notes as clients read them (followed onto the part as it is now), and their file. None of it
 * touches the Study.
 */

const RUN = "2026-12-02T12:30:00.000Z"
const FACE_ID = /\b[fe]\d+\b/
const NOTE_ID = /\bnote-\d+\b/

const MARKUP_CHANGES = [
  "markup.add",
  "markup.reply",
  "markup.resolve",
  "markup.reject",
  "markup.reopen",
] as const satisfies readonly MarkupChange["cmd"][]
const isMarkupChange = (command: Command): command is MarkupChange =>
  MARKUP_CHANGES.some((cmd) => cmd === command.cmd)

const markupCommand = (json: unknown): MarkupChange => {
  const decoded = decodeCommand(json)
  if (Result.isFailure(decoded)) throw new Error(decoded.failure.message)
  const command: Command = decoded.success
  if (!isMarkupChange(command)) throw new Error(`${command.cmd} is not a markup change`)
  return command
}

const placing = (study: Study): PlaceContext => ({
  study,
  spot: (_spot: ResultSpot) =>
    Result.succeed({ run: RUN, at: [30, 20, 5], place: "the top of the base" }),
})

const change = (book: MarkupBook, study: Study, json: unknown, author = human) =>
  changeBook(book, markupCommand(json), { author, at: RUN }, placing(study))

const changed = (book: MarkupBook, study: Study, json: unknown, author = human): MarkupBook => {
  const result = change(book, study, json, author)
  if (Result.isFailure(result)) throw new Error(result.failure.message)
  return result.success.book
}

const reimport = (study: Study, holes: readonly (readonly [number, number])[]): Study =>
  importGeometry(
    study,
    { cmd: "geometry.import", path: "bracket.step" },
    bracket({ holes, idOffset: 40 }),
    human,
    new Date(RUN),
  ).study

const read = (
  book: MarkupBook,
  study: Study,
  results: { run: string; stale: boolean } | null = null,
) => markupSnapshots(book, { study, results })

describe("adding a note", () => {
  it("ties it to a hole and says what it is on in words", () => {
    const study = bracketStudy()
    const result = change(emptyBook, study, { cmd: "markup.add", text: "M8 fits?", on: "hole1" })
    if (Result.isFailure(result)) throw new Error(result.failure.message)
    expect(result.success.markup.id).toBe("note-1")
    // Plain words for people, made only in describe.ts: never a string built beside the ids.
    expectTypeOf(result.success.change).toEqualTypeOf<PlainText>()
    expect(result.success.change).toMatch(/^Added a note on .*hole.*: “M8 fits\?”$/)
    expect(result.success.change).not.toMatch(NOTE_ID)
    expect(result.success.change).not.toMatch(FACE_ID)
    const [note] = read(result.success.book, study)
    expect(note).toMatchObject({ id: "note-1", state: { status: "open" } })
    expect(note?.anchor).toMatchObject({ on: "part", status: "anchored" })
  })

  it("puts a note on a point on the face nearest it, never naming a face id", () => {
    const study = bracketStudy()
    const book = changed(emptyBook, study, { cmd: "markup.add", text: "Burr", on: [30, 20, 5] })
    const [note] = read(book, study)
    expect(note?.anchor).toMatchObject({ status: "anchored", at: [30, 20, 5] })
    expect(JSON.stringify(note?.anchor)).not.toMatch(FACE_ID)
  })

  it("refuses an item that does not exist, and numbers notes without reusing ids", () => {
    const study = bracketStudy()
    const missing = expectFailure(
      change(emptyBook, study, { cmd: "markup.add", text: "x", on: "load-9" }),
    )
    expect(missing._tag).toBe("ItemNotFound")
    let book = changed(emptyBook, study, { cmd: "markup.add", text: "a", on: "hole1" })
    book = changed(book, study, { cmd: "markup.add", text: "b", on: "load-1" })
    expect(book.markups.map((m) => m.id)).toEqual(["note-1", "note-2"])
    expect(book.last).toBe(2)
  })
})

describe("deciding a note", () => {
  const study = bracketStudy()
  const book = changed(emptyBook, study, { cmd: "markup.add", text: "Why 500 N?", on: "load-1" })

  it("keeps replies with the note", () => {
    const next = changed(
      book,
      study,
      { cmd: "markup.reply", id: "note-1", text: "Spec 4.2" },
      agent,
    )
    expect(next.markups[0]?.replies).toEqual([{ author: agent, at: RUN, text: "Spec 4.2" }])
  })

  it("rejects with the reason, resolves, and reopens; refuses what does not follow", () => {
    const rejected = changed(book, study, {
      cmd: "markup.reject",
      id: "note-1",
      reason: "Per spec",
    })
    expect(rejected.markups[0]?.state).toEqual({
      status: "rejected",
      by: human,
      at: RUN,
      reason: "Per spec",
    })
    const again = expectFailure(change(rejected, study, { cmd: "markup.resolve", id: "note-1" }))
    expect(again.message).toMatch(/rejected/)
    expect(again.fix).toMatch(/markup\.reopen/)
    const reopened = changed(rejected, study, { cmd: "markup.reopen", id: "note-1" })
    expect(reopened.markups[0]?.state).toEqual({ status: "open" })
    expect(
      expectFailure(change(reopened, study, { cmd: "markup.reopen", id: "note-1" }))._tag,
    ).toBe("InvalidCommand")
    const resolved = changed(reopened, study, { cmd: "markup.resolve", id: "note-1" })
    expect(resolved.markups[0]?.state.status).toBe("resolved")
  })

  it("says each change in plain words, by what the note is on, never by its id", () => {
    const steps: readonly (readonly [unknown, RegExp])[] = [
      [
        { cmd: "markup.reply", id: "note-1", text: "Spec 4.2" },
        /^Replied to the note on .+: “Spec 4\.2”$/,
      ],
      [
        { cmd: "markup.reject", id: "note-1", reason: "Per spec" },
        /^Rejected the note on .+: “Per spec”$/,
      ],
      [{ cmd: "markup.reopen", id: "note-1" }, /^Reopened the note on .+$/],
      [{ cmd: "markup.resolve", id: "note-1" }, /^Resolved the note on .+$/],
    ]
    let current = book
    for (const [json, label] of steps) {
      const result = change(current, study, json)
      if (Result.isFailure(result)) throw new Error(result.failure.message)
      expect(result.success.change).toMatch(label)
      expect(result.success.change).not.toMatch(NOTE_ID)
      current = result.success.book
    }
  })

  it("names the notes there are when an id is wrong", () => {
    const error = expectFailure(change(book, study, { cmd: "markup.resolve", id: "note-7" }))
    expect(error._tag).toBe("MarkupNotFound")
    expect(error.fix).toContain("note-1")
  })

  it("lists open notes first", () => {
    let two = changed(book, study, { cmd: "markup.add", text: "Second", on: "hole2" })
    two = changed(two, study, { cmd: "markup.resolve", id: "note-1" })
    expect(read(two, study).map((m) => m.id)).toEqual(["note-2", "note-1"])
  })
})

describe("following the part", () => {
  const study = bracketStudy()
  const book = changed(emptyBook, study, { cmd: "markup.add", text: "Hole", on: "hole1" })

  it("follows a hole that moved, saying where it is now", () => {
    const [note] = read(
      book,
      reimport(study, [
        [40, 12],
        [35, 28],
      ]),
    )
    expect(note?.anchor).toMatchObject({ on: "part", status: "moved" })
    if (note?.anchor.status !== "moved") throw new Error("not moved")
    expect(note.anchor.at[0]).toBeCloseTo(40, 0)
    expect(note.anchor.place).not.toMatch(FACE_ID)
  })

  it("stays anchored when the same part comes back renumbered", () => {
    const [note] = read(
      book,
      reimport(study, [
        [35, 12],
        [35, 28],
      ]),
    )
    expect(note?.anchor.status).toBe("anchored")
  })

  it("reads gone when the hole was deleted, with what it was on", () => {
    const [note] = read(book, reimport(study, [[35, 28]]))
    expect(note?.anchor).toEqual({ on: "part", status: "gone", was: book.markups[0]?.anchor.was })
    expect(note?.anchor.was).toMatch(/hole/)
  })

  it("reads gone when its item is removed, and back when undone", () => {
    const onLoad = changed(emptyBook, study, { cmd: "markup.add", text: "Load", on: "load-1" })
    const removed = apply(study, { cmd: "item.remove", id: "load-1" }).study
    expect(read(onLoad, removed)[0]?.anchor).toMatchObject({
      on: "item",
      item: "load-1",
      status: "gone",
    })
    expect(read(onLoad, study)[0]?.anchor.status).toBe("anchored")
  })
})

describe("a note on the results", () => {
  const study = bracketStudy()
  const book = changed(emptyBook, study, { cmd: "markup.add", text: "Check", on: "weakest" })

  it("records its run, and goes stale with the results or a later run", () => {
    expect(book.markups[0]?.anchor).toMatchObject({ on: "result", spot: "weakest", run: RUN })
    expect(read(book, study, { run: RUN, stale: false })[0]?.anchor.status).toBe("anchored")
    expect(read(book, study, { run: RUN, stale: true })[0]?.anchor.status).toBe("stale")
    expect(
      read(book, study, { run: "2026-12-03T09:00:00.000Z", stale: false })[0]?.anchor.status,
    ).toBe("stale")
    expect(read(book, study, null)[0]?.anchor.status).toBe("stale")
  })
})

describe("the notes file", () => {
  it("sits beside the study and reads back what was written", () => {
    expect(markupsPathOf("/w/bracket.loadpath.json")).toBe("/w/bracket.loadpath.markups.json")
    const study = bracketStudy()
    let book = changed(emptyBook, study, { cmd: "markup.add", text: "a", on: "hole1" })
    book = changed(book, study, { cmd: "markup.reject", id: "note-1", reason: "no" })
    const text = serializeBook(book)
    expect(parseBook(text, "x.loadpath.markups.json")).toEqual(Result.succeed(book))
  })

  it("names the file when it cannot be read", () => {
    const error = expectFailure(parseBook("{", "/w/x.loadpath.markups.json"))
    expect(error._tag).toBe("StudyFileInvalid")
    expect(error.message).toContain("/w/x.loadpath.markups.json")
  })
})
