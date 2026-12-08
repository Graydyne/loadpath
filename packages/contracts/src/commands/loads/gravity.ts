import { Schema } from "effect"
import { FixedDirectionSchema } from "../../geometry"
import { kindEntry } from "../../kinds"
import { AccelerationSchema } from "../../quantities"
import { OptionalName } from "../shared"

export const GravityLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("gravity"),
  value: AccelerationSchema,
  direction: FixedDirectionSchema,
  name: OptionalName,
})
export type GravityLoad = typeof GravityLoadSchema.Type

export const GRAVITY_KIND = kindEntry({
  schema: GravityLoadSchema,
  available: true,
  noun: "gravity",
  when: "The part's own weight, or any steady acceleration of the whole part.",
  examples: [{ cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" }],
})
