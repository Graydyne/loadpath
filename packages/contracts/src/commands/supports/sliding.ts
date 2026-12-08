import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName, supportOrLoadTarget } from "../shared"

export const SlidingSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("sliding"),
  target: supportOrLoadTarget("The faces to hold."),
  name: OptionalName,
})

export const SLIDING_KIND = kindEntry({
  schema: SlidingSupportSchema,
  available: true,
  noun: "a sliding support",
  when: "No movement normal to the face, free in its plane: a face resting on a flat surface, a symmetry plane.",
  examples: [{ cmd: "support.add", kind: "sliding", target: "face.bottom" }],
})
