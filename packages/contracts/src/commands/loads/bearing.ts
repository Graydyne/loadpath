import { Schema } from "effect"
import { DirectionSchema } from "../../direction"
import { kindEntry } from "../../kinds"
import { ForceOrMassSchema } from "../../quantities"
import { OptionalName, supportOrLoadTarget } from "../shared"

export const BearingLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("bearing"),
  target: supportOrLoadTarget("A hole (cylindrical faces) loaded by a pin or bolt."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  name: OptionalName,
})
export type BearingLoad = typeof BearingLoadSchema.Type

export const BEARING_KIND = kindEntry({
  schema: BearingLoadSchema,
  available: true,
  noun: "a bearing load",
  when: "A bolt or pin pulling or pushing on a hole: the side of the hole facing the load carries it.",
  examples: [{ cmd: "load.add", kind: "bearing", target: "hole2", value: "1 kN", direction: "-Z" }],
})
