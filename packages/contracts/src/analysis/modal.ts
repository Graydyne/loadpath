import { Schema } from "effect"
import { FrequencySchema } from "../quantities"

/*
 * Frequency's own contract values (docs/specs/study-types/02-frequency.md), declared with their
 * final shapes by the study-types foundation.
 */

export const ExcitationSchema = Schema.Struct({
  /** "1500 rpm", "50 Hz": what drives the part. rpm is read as revolutions per minute. */
  frequency: FrequencySchema,
  /** Modes must stay outside [f / margin, f · margin]. Default √2 (1.414). */
  margin: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(1))),
  /** Multiples of the frequency that also excite (e.g. [1, 2] for a two-blade fan). Default [1]. */
  orders: Schema.optionalKey(
    Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
  ),
}).annotate({
  identifier: "Excitation",
  description:
    'What shakes the part, e.g. {"frequency": "1500 rpm"}; modes are kept √2× away unless margin says otherwise.',
})
export type Excitation = typeof ExcitationSchema.Type
