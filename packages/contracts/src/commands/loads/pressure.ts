import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { PressureSchema } from "../../quantities"
import { OptionalName, supportOrLoadTarget } from "../shared"

export const PressureLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("pressure"),
  target: supportOrLoadTarget("Faces under pressure."),
  value: PressureSchema,
  name: OptionalName,
})
export type PressureLoad = typeof PressureLoadSchema.Type

export const PRESSURE_KIND = kindEntry({
  schema: PressureLoadSchema,
  available: true,
  noun: "a pressure",
  when: "A pressure normal to faces: a fluid, a gas, a load spread per area.",
  examples: [{ cmd: "load.add", kind: "pressure", target: "face.top", value: "2 MPa" }],
})
