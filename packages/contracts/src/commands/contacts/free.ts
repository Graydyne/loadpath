import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName } from "../shared"
import { Between } from "./sides"

/** docs/specs/assemblies/04-free-pairs.md */
export const ContactFreeSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("free"),
  between: Between,
  name: OptionalName,
})

export const FREE_KIND = kindEntry({
  schema: ContactFreeSchema,
  available: false,
  noun: "a free (unjoined) pair",
  when: "Two touching sides that are not joined and never press on each other: a clearance, a loose cover.",
  examples: [{ cmd: "contact.set", kind: "free", between: ["body1", "body2"] }],
})
