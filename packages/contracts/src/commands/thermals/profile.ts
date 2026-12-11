import { Schema } from "effect"
import { TemperatureSchema, quantitySchema } from "../../quantities"

/*
 * How a thermal boundary changes over a transient run (ST-5): points in time, linear between them
 * and held after the last (CalculiX `*AMPLITUDE`). A steady study uses the item's own value.
 */

/** An instant of the run: 0 s or later. */
const InstantSchema = quantitySchema("time", "any").check(
  Schema.makeFilter((q) => q.value >= 0 || "a time in the run is 0 s or later."),
)

const increasing = <P extends { readonly at: { readonly value: number; readonly text: string } }>(
  points: readonly P[],
) => {
  for (let i = 1; i < points.length; i++) {
    const [before, after] = [points[i - 1], points[i]]
    if (before !== undefined && after !== undefined && after.at.value <= before.at.value)
      return `times must increase: ${after.at.text} comes after ${before.at.text}.`
  }
  return undefined
}

/** Heat over time: each point's factor multiplies the item's heat ("off" is 0). */
export const HeatProfileSchema = Schema.Array(
  Schema.Struct({
    at: InstantSchema,
    factor: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
)
  .check(Schema.isMinLength(2))
  .check(Schema.makeFilter(increasing))
  .annotate({
    description:
      'Transient only: the heat over time as factors on its value, e.g. [{"at": "0 s", "factor": 1}, {"at": "60 s", "factor": 1}, {"at": "61 s", "factor": 0}] for 60 s on, then off.',
  })
export type HeatProfile = typeof HeatProfileSchema.Type

/** A held temperature over time. */
export const TemperatureProfileSchema = Schema.Array(
  Schema.Struct({ at: InstantSchema, value: TemperatureSchema }),
)
  .check(Schema.isMinLength(2))
  .check(Schema.makeFilter(increasing))
  .annotate({
    description:
      'Transient only: the temperature over time, e.g. [{"at": "0 s", "value": "20 °C"}, {"at": "120 s", "value": "100 °C"}] for a ramp.',
  })
export type TemperatureProfile = typeof TemperatureProfileSchema.Type
