import { Schema } from "effect"
import { DirectionSchema } from "../../direction"
import { kindEntry } from "../../kinds"
import { MomentSchema } from "../../quantities"
import { OptionalName, supportOrLoadTarget } from "../shared"

/** docs/specs/loads-elements-results/02-torque.md */
export const TorqueLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("torque"),
  target: supportOrLoadTarget("Faces the torque twists: a bore, a shaft face or a flat end."),
  value: MomentSchema,
  axis: Schema.optionalKey(
    DirectionSchema.annotate({
      description:
        'Axis to twist about. Default: the target\'s own axis (a hole or a round face). {"along": "hole2"}, "+Z", or {"normal": …}.',
    }),
  ),
  reverse: Schema.optionalKey(Schema.Boolean),
  name: OptionalName,
})
export type TorqueLoad = typeof TorqueLoadSchema.Type

export const TORQUE_KIND = kindEntry({
  schema: TorqueLoadSchema,
  available: false,
  noun: "a torque",
  when: "A twisting moment on faces (a shaft end, a bore, a hub), about the target's own axis unless axis is given.",
  examples: [{ cmd: "load.add", kind: "torque", target: "hole2", value: "35 N*m" }],
})
