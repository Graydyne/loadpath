import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { quantitySchema } from "../../quantities"
import { OptionalName } from "../shared"
import { ThermalTarget } from "./target"

/** docs/specs/study-types/04-thermal-boundaries.md */
export const HeatPowerSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("heatPower"),
  /** Faces: the power enters through them, spread by area. Absent: generated in the whole part. */
  target: Schema.optionalKey(ThermalTarget),
  value: quantitySchema("power", "nonzero"),
  name: OptionalName,
})

export const HEAT_POWER_KIND = kindEntry({
  schema: HeatPowerSchema,
  available: false,
  noun: "a heat power",
  when: "A total heat power through faces or generated in the whole part: a chip, a motor's losses.",
  examples: [{ cmd: "thermal.add", kind: "heatPower", target: "face.top", value: "10 W" }],
})
