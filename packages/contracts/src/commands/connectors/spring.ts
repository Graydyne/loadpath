import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { RotationalStiffnessSchema, StiffnessSchema } from "../../quantities"
import { OptionalName, supportOrLoadTarget } from "../shared"

/** docs/specs/assemblies/07-springs-and-rigid-links.md */
export const ConnectorSpringSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("spring"),
  from: supportOrLoadTarget("Faces at one end."),
  to: supportOrLoadTarget("Faces at the other end."),
  /** Along the line between the two faces' centres. */
  axial: StiffnessSchema,
  /** Across it; omit for none. */
  shear: Schema.optionalKey(StiffnessSchema),
  bending: Schema.optionalKey(RotationalStiffnessSchema),
  torsion: Schema.optionalKey(RotationalStiffnessSchema),
  name: OptionalName,
})

export const SPRING_KIND = kindEntry({
  schema: ConnectorSpringSchema,
  available: false,
  noun: "a spring connector",
  when: "A spring between two sets of faces: a mount, a bushing, a part not modelled but known by its stiffness.",
  examples: [
    { cmd: "connector.add", kind: "spring", from: "hole1", to: "hole3", axial: "2000 N/mm" },
  ],
})
