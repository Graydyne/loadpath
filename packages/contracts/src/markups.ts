import { Schema } from "effect"
import { MarkupIdSchema, RESULT_SPOTS } from "./commands"
import { ItemIdSchema, Vec3Schema } from "./geometry"
import { AuthorSchema } from "./results"

/*
 * Review notes as every client sees them (markup.list, the snapshot, the report). Where a note is
 * now is worked out from the current part and results each time, never stored: a note on a part's
 * faces is "anchored", "moved" (its faces matched on a changed part, somewhere else), "waiting"
 * (the match is a guess) or "gone"; a note on a spot of the results is "anchored" while its run
 * is the current one and "stale" after. Only a note that has a place on the part now has `at`,
 * so a gone note cannot be drawn as a pin.
 */

const IsoTimestamp = Schema.String.check(
  Schema.makeFilter((s) => !Number.isNaN(Date.parse(s)) || "must be an ISO 8601 timestamp"),
)

/** Open until someone resolves it, or rejects it with a reason; either can be reopened. */
export const MarkupStateSchema = Schema.Union([
  Schema.Struct({ status: Schema.Literal("open") }),
  Schema.Struct({ status: Schema.Literal("resolved"), by: AuthorSchema, at: IsoTimestamp }),
  Schema.Struct({
    status: Schema.Literal("rejected"),
    by: AuthorSchema,
    at: IsoTimestamp,
    reason: Schema.String,
  }),
]).annotate({ identifier: "MarkupState" })
export type MarkupState = typeof MarkupStateSchema.Type
export type MarkupStatus = MarkupState["status"]

export const MarkupReplySnapshotSchema = Schema.Struct({
  author: AuthorSchema,
  at: IsoTimestamp,
  text: Schema.String,
}).annotate({ identifier: "MarkupReplySnapshot" })
export type MarkupReplySnapshot = typeof MarkupReplySnapshotSchema.Type

/** What a note on the part is tied to: faces (a selector or a point), or an item's faces. */
const PartTie = {
  on: Schema.Literal("part"),
} as const
const ItemTie = {
  on: Schema.Literal("item"),
  item: ItemIdSchema,
} as const

/**
 * `was`: what the note was put on, in words ("the right hole in the base"). `place`: where it is
 * now, in words. `at`: where its pin goes now (mm).
 */
const placed = <S extends string>(status: S) =>
  ({
    status: Schema.Literal(status),
    was: Schema.String,
    place: Schema.String,
    at: Vec3Schema,
  }) as const

const onPart = <F extends Schema.Struct.Fields>(tie: F) => [
  Schema.Struct({ ...tie, ...placed("anchored") }),
  Schema.Struct({ ...tie, ...placed("moved") }),
  /** The part changed and its faces may be elsewhere: `place` and `at` are the best guess. */
  Schema.Struct({ ...tie, ...placed("waiting") }),
  /** Nothing on the part matches what it was on, or its item was removed. */
  Schema.Struct({ ...tie, status: Schema.Literal("gone"), was: Schema.String }),
]

/** A note on a named spot of one run: `run` is that run's finishedAt. */
const onResult = (status: "anchored" | "stale") =>
  Schema.Struct({
    on: Schema.Literal("result"),
    spot: Schema.Literals(RESULT_SPOTS),
    run: IsoTimestamp,
    ...placed(status),
  })

export const MarkupAnchorSnapshotSchema = Schema.Union([
  ...onPart(PartTie),
  ...onPart(ItemTie),
  onResult("anchored"),
  /** The results it was put on are out of date or replaced by a later run. */
  onResult("stale"),
]).annotate({ identifier: "MarkupAnchorSnapshot" })
export type MarkupAnchorSnapshot = typeof MarkupAnchorSnapshotSchema.Type
export type AnchorStatus = MarkupAnchorSnapshot["status"]

export const MarkupSnapshotSchema = Schema.Struct({
  id: MarkupIdSchema,
  text: Schema.String,
  author: AuthorSchema,
  at: IsoTimestamp,
  state: MarkupStateSchema,
  replies: Schema.Array(MarkupReplySnapshotSchema),
  anchor: MarkupAnchorSnapshotSchema,
}).annotate({ identifier: "MarkupSnapshot" })
export type MarkupSnapshot = typeof MarkupSnapshotSchema.Type

/** Every markup command but markup.list: the note as it is now, and what changed in words. */
export const MarkupChangedSchema = Schema.Struct({
  markup: MarkupSnapshotSchema,
  /** "Added a note on the right hole in the base: “M8 fits?”", without its author or its id. */
  change: Schema.String,
  /** `change` with its author, for display. */
  sentence: Schema.String,
}).annotate({ identifier: "MarkupChanged" })
export type MarkupChanged = typeof MarkupChangedSchema.Type

export const MarkupsListedSchema = Schema.Struct({
  /** Open notes first, each group oldest first. */
  markups: Schema.Array(MarkupSnapshotSchema),
  /** The notes file beside the study; null until the study is saved (notes wait in memory). */
  file: Schema.NullOr(Schema.String),
}).annotate({ identifier: "MarkupsListed" })
export type MarkupsListed = typeof MarkupsListedSchema.Type

const sentenceStart = (s: string) => (s === "" ? s : `${s[0]?.toUpperCase()}${s.slice(1)}`)

/**
 * Where a note is, as one phrase people read (the report, the app, an agent's reply): its place
 * now, and what became of what it was on. Never a face id: every place is already in words.
 */
export const anchorWords = (anchor: MarkupAnchorSnapshot): string => {
  switch (anchor.status) {
    case "anchored":
      return sentenceStart(anchor.place)
    case "moved":
      return `${sentenceStart(anchor.place)}, moved from ${anchor.was}`
    case "waiting":
      return `Probably ${anchor.place}: the part changed, so check it`
    case "gone":
      return `${sentenceStart(anchor.was)}, no longer on the part`
    case "stale":
      return `${sentenceStart(anchor.was)}, on results that are out of date`
  }
}
