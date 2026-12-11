import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { quantitySchema } from "../../quantities"
import { OptionalName } from "../shared"
import { HeatProfileSchema } from "./profile"
import { ThermalTarget } from "./target"

/** docs/specs/study-types/04-thermal-boundaries.md. Positive flows into the part. */
export const HeatFluxSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("heatFlux"),
  target: ThermalTarget,
  value: quantitySchema("heatFlux", "nonzero"),
  profile: Schema.optionalKey(HeatProfileSchema),
  name: OptionalName,
})

export const HEAT_FLUX_KIND = kindEntry({
  schema: HeatFluxSchema,
  available: true,
  noun: "a heat flux",
  when: "Heat entering (or leaving) faces per area: sunlight, a heater pad.",
  examples: [{ cmd: "thermal.add", kind: "heatFlux", target: "face.top", value: "500 W/m^2" }],
})
