import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { TemperatureSchema } from "../../quantities"
import { OptionalName } from "../shared"

/** docs/specs/study-types/06-temperature-load.md */
export const TemperatureLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("temperature"),
  /** The whole part's temperature in service. */
  value: TemperatureSchema,
  /** The stress-free temperature (assembly). Default "20 °C". */
  reference: Schema.optionalKey(TemperatureSchema),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (l) =>
      l.reference === undefined ||
      l.reference.value !== l.value.value ||
      "The temperature equals its reference, so nothing expands. Give the service temperature.",
  ),
)
export type TemperatureLoad = typeof TemperatureLoadSchema.Type

export const TEMPERATURE_KIND = kindEntry({
  schema: TemperatureLoadSchema,
  available: false,
  noun: "a service temperature",
  when: "The whole part at a service temperature: it grows or shrinks and the fixtures resist it.",
  examples: [{ cmd: "load.add", kind: "temperature", value: "80 °C" }],
})
