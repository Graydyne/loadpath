import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { LengthSchema } from "../../quantities"
import { OptionalName } from "../shared"
import { Between, Friction } from "./sides"

/** docs/specs/assemblies/06-shrink-fit.md */
export const ContactShrinkFitSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("shrinkFit"),
  between: Between,
  interference: Schema.optionalKey(
    LengthSchema.annotate({
      description: "Radial interference; omit to take it from the CAD overlap.",
    }),
  ),
  friction: Schema.optionalKey(Friction),
  name: OptionalName,
})

export const SHRINK_FIT_KIND = kindEntry({
  schema: ContactShrinkFitSchema,
  available: false,
  noun: "a shrink fit",
  when: "A shaft or pin pressed into a smaller hole: the interference squeezes both sides.",
  examples: [{ cmd: "contact.set", kind: "shrinkFit", between: ["hole1", "body2"] }],
})
