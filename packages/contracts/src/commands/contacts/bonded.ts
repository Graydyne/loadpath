import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName } from "../shared"
import { Between } from "./sides"

/** docs/specs/assemblies/03-bonded-ties.md; `joint` from loads-elements-results/13. */
export const ContactBondedSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("bonded"),
  between: Between,
  joint: Schema.optionalKey(
    Schema.Literals(["welded", "hinge"]).annotate({
      description:
        "Only where a shell edge meets a solid: welded (default) carries bending; hinge lets the edge turn.",
    }),
  ),
  name: OptionalName,
})

export const BONDED_KIND = kindEntry({
  schema: ContactBondedSchema,
  available: false,
  noun: "a bonded connection",
  when: "Two sides glued together, across a small gap or mismatched meshes: welds, bonded joints, press fits treated as one part.",
  examples: [{ cmd: "contact.set", kind: "bonded", between: ["body1", "body2"] }],
})
