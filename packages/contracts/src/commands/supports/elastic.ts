import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { FoundationModulusSchema, LengthSchema, StressSchema } from "../../quantities"
import { OptionalName, supportOrLoadTarget } from "../shared"

/** docs/specs/loads-elements-results/09-elastic-support.md */
export const ElasticSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("elastic"),
  target: supportOrLoadTarget("Faces resting on something springy (a pad, soil, a mount)."),
  stiffness: Schema.Union([
    FoundationModulusSchema,
    Schema.Struct({ thickness: LengthSchema, modulus: StressSchema }),
  ]),
  shear: Schema.optionalKey(FoundationModulusSchema),
  name: OptionalName,
})

export const ELASTIC_KIND = kindEntry({
  schema: ElasticSupportSchema,
  available: false,
  noun: "an elastic support",
  when: "Faces resting on something springy (a rubber pad, soil, an elastomer mount) that gives under load.",
  examples: [
    { cmd: "support.add", kind: "elastic", target: "face.bottom", stiffness: "1.6 N/mm^3" },
    {
      cmd: "support.add",
      kind: "elastic",
      target: "face.bottom",
      stiffness: { thickness: "5 mm", modulus: "8 MPa" },
    },
  ],
})
