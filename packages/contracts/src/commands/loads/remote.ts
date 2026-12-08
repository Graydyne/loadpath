import { Schema } from "effect"
import { DirectionSchema } from "../../direction"
import { Vec3Schema } from "../../geometry"
import { kindEntry } from "../../kinds"
import { ForceOrMassSchema } from "../../quantities"
import { OptionalName, supportOrLoadTarget } from "../shared"

export const RemoteLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("remote"),
  target: supportOrLoadTarget("Faces the remote force is transferred through."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  point: Vec3Schema.annotate({
    description: "Where the force acts, [x, y, z] in mm; may be off the part (lever arm).",
  }),
  name: OptionalName,
})
export type RemoteLoad = typeof RemoteLoadSchema.Type

export const REMOTE_KIND = kindEntry({
  schema: RemoteLoadSchema,
  available: true,
  noun: "a remote force",
  when: "A force applied at a point off the part (a lever, a bracket arm), carried through faces.",
  examples: [
    {
      cmd: "load.add",
      kind: "remote",
      target: "face.+X",
      value: "200 N",
      direction: "-Z",
      point: [80, 20, 5],
    },
  ],
})
