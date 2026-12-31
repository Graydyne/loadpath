import { type Brand, Schema } from "effect"
import { ItemIdSchema, Vec3Schema } from "../geometry"
import { SelectorSchema } from "../selector"
import { RESULT_SPOTS } from "./results"

/*
 * Review notes ("markups"): notes tied to a place on the part or a spot of the results. They live
 * beside the study in their own file, never in the study or its undo history, so none of these
 * commands changes the study.
 */

/** A review note: "note-1", "note-2", numbered in the order they were added and never reused. */
export type MarkupId = string & Brand.Brand<"MarkupId">

export const MarkupIdSchema = Schema.String.check(
  Schema.isPattern(/^note-[1-9][0-9]*$/, {
    message: 'Note ids look like "note-1". List every note with markup.list.',
  }),
).pipe(Schema.brand("MarkupId"))

export const makeMarkupId = (n: number): MarkupId => MarkupIdSchema.make(`note-${n}`)

/** The longest note, reply or reason, in characters. */
export const MARKUP_TEXT_MAX = 4000

/** What a person wrote: trimmed, never empty. */
const NoteTextSchema = Schema.Trim.check(
  Schema.isMinLength(1, { message: "must say something" }),
  Schema.isMaxLength(MARKUP_TEXT_MAX),
)

/**
 * Where a note goes: a named spot of the results ("weakest", "max"), a point [x, y, z] in mm on
 * the part (the face nearest it), an item id (its faces), or a selector (those faces).
 */
export const MarkupOnSchema = Schema.Union([
  Schema.Literals(RESULT_SPOTS),
  Vec3Schema,
  ItemIdSchema,
  SelectorSchema,
]).annotate({
  description:
    '"weakest" or "max" (a spot of the last run), a point [x, y, z] in mm, an item id ("load-1") or a selector ("hole1", {"query": …}).',
})
export type MarkupOn = typeof MarkupOnSchema.Type

export const MarkupAddSchema = Schema.Struct({
  cmd: Schema.Literal("markup.add"),
  text: NoteTextSchema,
  on: MarkupOnSchema,
})

export const MarkupListSchema = Schema.Struct({ cmd: Schema.Literal("markup.list") })

export const MarkupReplySchema = Schema.Struct({
  cmd: Schema.Literal("markup.reply"),
  id: MarkupIdSchema,
  text: NoteTextSchema,
})

export const MarkupResolveSchema = Schema.Struct({
  cmd: Schema.Literal("markup.resolve"),
  id: MarkupIdSchema,
})

/** Rejecting a note says why, so whoever wrote it learns what was decided. */
export const MarkupRejectSchema = Schema.Struct({
  cmd: Schema.Literal("markup.reject"),
  id: MarkupIdSchema,
  reason: NoteTextSchema,
})

export const MarkupReopenSchema = Schema.Struct({
  cmd: Schema.Literal("markup.reopen"),
  id: MarkupIdSchema,
})

/** Every markup command, for the session command union. */
export const MARKUP_COMMANDS = [
  MarkupAddSchema,
  MarkupListSchema,
  MarkupReplySchema,
  MarkupResolveSchema,
  MarkupRejectSchema,
  MarkupReopenSchema,
] as const

export type MarkupAdd = typeof MarkupAddSchema.Type
export type MarkupList = typeof MarkupListSchema.Type
export type MarkupReply = typeof MarkupReplySchema.Type
export type MarkupResolve = typeof MarkupResolveSchema.Type
export type MarkupReject = typeof MarkupRejectSchema.Type
export type MarkupReopen = typeof MarkupReopenSchema.Type
/** A command that changes a note (every markup command but markup.list). */
export type MarkupChange = MarkupAdd | MarkupReply | MarkupResolve | MarkupReject | MarkupReopen
