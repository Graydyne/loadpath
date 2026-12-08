import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { quantitySchema } from "../../quantities"
import { OptionalName } from "../shared"
import { ThermalTarget } from "./target"

/** docs/specs/study-types/04-thermal-boundaries.md. Positive flows into the part. */
export const HeatFluxSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("heatFlux"),
  target: ThermalTarget,
  value: quantitySchema("heatFlux", "nonzero"),
  name: OptionalName,
})

export const HEAT_FLUX_KIND = kindEntry({
  schema: HeatFluxSchema,
  available: false,
  noun: "a heat flux",
  when: "Heat entering (or leaving) faces per area: sunlight, a heater pad.",
  examples: [{ cmd: "thermal.add", kind: "heatFlux", target: "face.top", value: "500 W/m^2" }],
})
