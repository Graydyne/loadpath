import { Schema } from "effect"
import { BOLT_GRADES, BOLT_SIZES } from "../../bolts"
import { kindEntry } from "../../kinds"
import { ForceSchema } from "../../quantities"
import { OptionalName, target } from "../shared"

/** docs/specs/assemblies/08-bolt-connector.md; `preload` is 09's. */
export const ConnectorBoltSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("bolt"),
  through: target("The coaxial holes the bolt passes through, head side first."),
  into: Schema.optionalKey(target("A tapped hole the bolt screws into, instead of a nut.")),
  size: Schema.Literals(BOLT_SIZES),
  grade: Schema.optionalKey(Schema.Literals(BOLT_GRADES)),
  preload: Schema.optionalKey(ForceSchema),
  name: OptionalName,
})

export const BOLT_KIND = kindEntry({
  schema: ConnectorBoltSchema,
  available: false,
  noun: "a bolt",
  when: "A metric bolt through coaxial holes, with a nut or into a tapped hole; optionally preloaded.",
  examples: [{ cmd: "connector.add", kind: "bolt", through: "holes.mount", size: "M8" }],
})
