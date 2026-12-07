import { Schema } from "effect"
import { OptionalName, supportOrLoadTarget } from "./shared"

/* support.add: the fixture kinds. */

export const SUPPORT_KINDS = ["fixed", "sliding", "pinned"] as const
export type SupportKind = (typeof SUPPORT_KINDS)[number]

export const SupportAddSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literals(SUPPORT_KINDS).annotate({
    description:
      '"fixed": no movement at all. "sliding": no movement normal to the face, free in-plane (symmetry planes, resting contact). "pinned": on a hole, free to rotate about its axis only (pins, bolts with clearance).',
  }),
  target: supportOrLoadTarget("The faces to hold."),
  name: OptionalName,
})

/** This family's setup commands, in the order the command unions list them. */
export const SUPPORT_SETUP = [SupportAddSchema] as const

export type SupportAdd = typeof SupportAddSchema.Type
