import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { TemperatureSchema } from "../../quantities"
import { OptionalName } from "../shared"
import { ThermalTarget } from "./target"

/** docs/specs/study-types/04-thermal-boundaries.md */
export const RadiationSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("radiation"),
  target: ThermalTarget,
  emissivity: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  ambient: TemperatureSchema,
  name: OptionalName,
})

export const RADIATION_KIND = kindEntry({
  schema: RadiationSchema,
  available: false,
  noun: "radiation",
  when: "Faces radiating heat to their surroundings: hot parts, anything in vacuum.",
  examples: [
    {
      cmd: "thermal.add",
      kind: "radiation",
      target: "face.top",
      emissivity: 0.8,
      ambient: "20 °C",
    },
  ],
})
