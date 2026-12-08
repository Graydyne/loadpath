import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { quantitySchema } from "../../quantities"
import { OptionalName, RemotePointSchema, supportOrLoadTarget } from "../shared"

/** docs/specs/loads-elements-results/05-remote-mass.md */
export const MassLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("mass"),
  target: supportOrLoadTarget("Faces the mass hangs from."),
  point: RemotePointSchema,
  value: quantitySchema("mass", "positive"),
  behaviour: Schema.optionalKey(Schema.Literals(["rigid", "deformable"])),
  name: OptionalName,
})
export type MassLoad = typeof MassLoadSchema.Type

export const MASS_KIND = kindEntry({
  schema: MassLoadSchema,
  available: false,
  noun: "a carried mass",
  when: "A heavy component carried on faces (a motor, a counterweight): its weight under gravity or spin, its inertia in modes.",
  examples: [
    { cmd: "load.add", kind: "mass", target: "face.top", point: [20, 20, 80], value: "2.4 kg" },
  ],
})
