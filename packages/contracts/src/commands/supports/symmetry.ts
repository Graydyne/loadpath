import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName, supportOrLoadTarget } from "../shared"

/** docs/specs/loads-elements-results/08-symmetry.md */
export const SymmetrySupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("symmetry"),
  target: supportOrLoadTarget("Flat faces where the model was cut in half."),
  name: OptionalName,
})

export const SYMMETRY_KIND = kindEntry({
  schema: SymmetrySupportSchema,
  available: false,
  noun: "a symmetry plane",
  when: "A flat face where the model was cut in half along its plane of symmetry.",
  examples: [{ cmd: "support.add", kind: "symmetry", target: "face.+X" }],
})
