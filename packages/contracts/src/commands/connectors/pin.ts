import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { LengthSchema } from "../../quantities"
import { OptionalName, target } from "../shared"

/** docs/specs/assemblies/10-pin-connector.md */
export const ConnectorPinSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("pin"),
  holes: target("The coaxial holes the pin passes through."),
  /** Default: the smallest hole's. */
  diameter: Schema.optionalKey(LengthSchema),
  /** Default free. */
  rotation: Schema.optionalKey(Schema.Literals(["free", "locked"])),
  /** Default locked (a retained pin). */
  axial: Schema.optionalKey(Schema.Literals(["free", "locked"])),
  name: OptionalName,
})

export const PIN_KIND = kindEntry({
  schema: ConnectorPinSchema,
  available: false,
  noun: "a pin connector",
  when: "A pin through coaxial holes of two parts, a hinge that lets them turn about it.",
  examples: [{ cmd: "connector.add", kind: "pin", holes: "holes.hinge" }],
})
