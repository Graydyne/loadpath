import { Schema } from "effect"
import { ItemIdSchema } from "./geometry"
import { AuthorSchema } from "./results"

/*
 * The setup in plain words, as study.check's intent and a proposal's summary give it. Its own
 * module so the snapshot (proposals) and the command values can both use it.
 */

export const INTENT_TOPICS = [
  "material",
  "connection",
  "support",
  "load",
  "thermal",
  "criteria",
] as const
export type IntentTopic = (typeof INTENT_TOPICS)[number]

/** The history entry that last set a line's value: who set it, and how far to undo it. */
export const SetBySchema = Schema.Struct({
  entry: Schema.String.check(Schema.isPattern(/^h-[1-9][0-9]*$/)),
  cmd: Schema.String,
  author: AuthorSchema,
}).annotate({ identifier: "SetBy" })
export type SetBy = typeof SetBySchema.Type

/**
 * One fact of the setup in plain words ("Held fixed at the left hole in the base"), never a face
 * id. `item` is the support or load it describes; `setBy` is null when nothing in the study's
 * history set it (a study file written before history was kept, or the empty default).
 */
export const IntentLineSchema = Schema.Struct({
  topic: Schema.Literals(INTENT_TOPICS),
  sentence: Schema.String,
  item: Schema.optionalKey(ItemIdSchema),
  setBy: Schema.NullOr(SetBySchema),
}).annotate({ identifier: "IntentLine" })
export type IntentLine = typeof IntentLineSchema.Type
