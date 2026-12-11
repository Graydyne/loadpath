import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { TemperatureSchema } from "../../quantities"
import { OptionalName } from "../shared"
import { TemperatureProfileSchema } from "./profile"
import { ThermalTarget } from "./target"

/** docs/specs/study-types/04-thermal-boundaries.md */
export const TemperatureBoundarySchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("temperature"),
  target: ThermalTarget,
  value: TemperatureSchema,
  profile: Schema.optionalKey(TemperatureProfileSchema),
  name: OptionalName,
})

export const TEMPERATURE_BOUNDARY_KIND = kindEntry({
  schema: TemperatureBoundarySchema,
  available: true,
  noun: "a fixed face temperature",
  when: "Faces held at a known temperature: a face on a large heat sink, a fluid-cooled wall.",
  examples: [{ cmd: "thermal.add", kind: "temperature", target: "face.bottom", value: "20 °C" }],
})
