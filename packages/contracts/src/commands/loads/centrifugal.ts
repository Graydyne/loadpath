import { Schema } from "effect"
import { DirectionSchema } from "../../direction"
import { kindEntry } from "../../kinds"
import { AngularVelocitySchema } from "../../quantities"
import { OptionalName } from "../shared"

/** docs/specs/loads-elements-results/03-centrifugal.md */
export const CentrifugalLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("centrifugal"),
  value: AngularVelocitySchema,
  axis: Schema.optionalKey(
    DirectionSchema.annotate({
      description:
        'Spin axis. Default: the part\'s own axis of rotation (its largest coaxial bores and bosses). {"along": "hole1"} or "+Z".',
    }),
  ),
  name: OptionalName,
})
export type CentrifugalLoad = typeof CentrifugalLoadSchema.Type

export const CENTRIFUGAL_KIND = kindEntry({
  schema: CentrifugalLoadSchema,
  available: false,
  noun: "a spinning (centrifugal) load",
  when: "The part spinning about an axis (a rotor, a fan, a pulley): every point pulled outward by its own mass.",
  examples: [{ cmd: "load.add", kind: "centrifugal", value: "12000 rpm" }],
})
