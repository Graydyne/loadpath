import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { NotesPanel } from "../src/components/inspector/NotesPanel"
import { ReportDocument } from "../src/components/report/ReportPage"
import { REPORT_STATES } from "../src/gallery/areas/report"
import {
  DECIDED_NOTES,
  NOTES,
  type SnapshotFixtureInput,
  snapshotFixture,
} from "../src/gallery/fixtures"
import { noteCallouts } from "../src/lib/notes"

/*
 * Review notes in the app: a pin for every open note that has a place on the part, and words
 * (never face ids) for where each note is, in the dock and in the report.
 */

const FACE_ID = /\b[fe]\d+\b/
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
const snapWith = (markups: NonNullable<SnapshotFixtureInput["markups"]>) =>
  snapshotFixture({ markups })

describe("note pins", () => {
  it("pins open notes that have a place, and none that are gone or decided", () => {
    const snap = snapWith([
      NOTES.anchored,
      NOTES.moved,
      NOTES.waiting,
      NOTES.gone,
      NOTES.stale,
      DECIDED_NOTES.resolved,
      DECIDED_NOTES.rejected,
    ])
    const pins = noteCallouts(snap.markups)
    expect(pins.map((p) => p.key)).toEqual(["note-1", "note-2", "note-3", "note-5"])
    expect(pins.every((p) => p.tone === "note")).toBe(true)
    expect(pins[1]).toMatchObject({ label: "Note 2", at: [40, 10, 4] })
  })

  it("rides the deformed shape when a result is drawn", () => {
    const [pin] = noteCallouts(snapWith([NOTES.anchored]).markups, () => [0, 0, -0.1])
    expect(pin?.shift).toEqual([0, 0, -0.1])
  })
})

const panel = (markups: Parameters<typeof snapWith>[0]) =>
  text(
    renderToStaticMarkup(
      createElement(NotesPanel, {
        snap: snapWith(markups),
        send: () => Promise.resolve({ ok: true as const, value: null, events: [] }),
      }),
    ),
  )

describe("the notes panel", () => {
  it("says where each note is in words: moved, a guess, gone or out of date", () => {
    const out = panel([NOTES.moved, NOTES.waiting, NOTES.gone, NOTES.stale])
    expect(out).toContain("Note 2: The hole at (40, 10, 4), moved from the hole at (60, 10, 4)")
    expect(out).toContain("Probably the inside corner of the bend: the part changed, so check it")
    expect(out).toContain("Fixed-1 on the mount holes, no longer on the part")
    expect(out).toContain("on results that are out of date")
    expect(out).not.toMatch(FACE_ID)
  })

  it("offers Reopen on a decided note and says who decided it and why", () => {
    const out = panel([DECIDED_NOTES.rejected])
    expect(out).toContain("Rejected by Maya Chen: The bolt is preloaded, so fixed is right.")
    expect(out).toContain("Reopen")
    expect(out).not.toContain("Resolve")
  })
})

describe("the report's review notes", () => {
  it("lists the open notes only, where each is in words", () => {
    const out = text(
      renderToStaticMarkup(createElement(ReportDocument, { snap: REPORT_STATES["review-notes"] })),
    )
    expect(out).toContain("Review notes")
    expect(out).toContain("It is 2.3 hole diameters.")
    expect(out).toContain("Fixed-1 on the mount holes, no longer on the part")
    // note-2 was resolved: it is left out.
    expect(out).not.toContain("Bolt preload is not modelled at this hole")
  })
})
