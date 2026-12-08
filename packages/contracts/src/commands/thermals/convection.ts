import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { TemperatureSchema, VelocitySchema, quantitySchema } from "../../quantities"
import { OptionalName } from "../shared"
import { ThermalTarget } from "./target"

/** docs/specs/study-types/04-thermal-boundaries.md */
export const ConvectionSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("convection"),
  target: ThermalTarget,
  ambient: TemperatureSchema,
  /** Exactly one of: a film coefficient you know, or an environment Loadpath works h out for. */
  coefficient: Schema.optionalKey(quantitySchema("filmCoefficient", "positive")),
  air: Schema.optionalKey(
    Schema.Union([Schema.Literal("still"), Schema.Struct({ speed: VelocitySchema })]),
  ),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (c) =>
      (c.coefficient === undefined) !== (c.air === undefined) ||
      'Give either "coefficient" (e.g. "25 W/(m^2*K)") or "air" ("still" or {"speed": "2 m/s"}), not both.',
  ),
)

export const CONVECTION_KIND = kindEntry({
  schema: ConvectionSchema,
  available: false,
  noun: "convection",
  when: "Faces cooled or heated by surrounding air or fluid, from a known film coefficient or from still or moving air.",
  examples: [
    { cmd: "thermal.add", kind: "convection", target: "face.top", ambient: "25 °C", air: "still" },
  ],
})
