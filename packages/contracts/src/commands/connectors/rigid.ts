import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName, supportOrLoadTarget } from "../shared"

/** docs/specs/assemblies/07-springs-and-rigid-links.md */
export const ConnectorRigidSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("rigid"),
  faces: Schema.NonEmptyArray(supportOrLoadTarget("Faces that move together as one rigid piece.")),
  name: OptionalName,
})

export const RIGID_KIND = kindEntry({
  schema: ConnectorRigidSchema,
  available: false,
  noun: "a rigid link",
  when: "Faces that move together as one stiff piece not worth modelling: a thick plate, a dowel.",
  examples: [{ cmd: "connector.add", kind: "rigid", faces: ["hole1", "hole2"] }],
})
