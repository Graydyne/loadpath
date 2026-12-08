import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName } from "../shared"
import { Between, Friction } from "./sides"

/** docs/specs/assemblies/05-contact.md */
export const ContactContactSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("contact"),
  between: Between,
  friction: Schema.optionalKey(Friction),
  name: OptionalName,
})

export const CONTACT_PAIR_KIND = kindEntry({
  schema: ContactContactSchema,
  available: false,
  noun: "contact between bodies",
  when: "Two sides that push on each other but can separate or slide: a part resting on another, a clamp.",
  examples: [{ cmd: "contact.set", kind: "contact", between: ["body1", "body2"], friction: 0.2 }],
})
