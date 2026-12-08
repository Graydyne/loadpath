import { Schema } from "effect"
import { DirectionSchema } from "../../direction"
import { kindEntry } from "../../kinds"
import { ForceOrMassSchema } from "../../quantities"
import { OptionalName, supportOrLoadTarget } from "../shared"

export const ForceLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("force"),
  target: supportOrLoadTarget("Faces that share the force (spread by area)."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  name: OptionalName,
})
export type ForceLoad = typeof ForceLoadSchema.Type

export const FORCE_KIND = kindEntry({
  schema: ForceLoadSchema,
  available: true,
  noun: "a force",
  when: "A total force spread over faces by area: a hand pushing, a part resting on it.",
  examples: [
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "5 kg",
      direction: { normal: "face.top" },
    },
  ],
})
