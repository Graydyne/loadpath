import { Schema } from "effect"
import { kindEntry } from "../kinds"

/** body.idealise: docs/specs/loads-elements-results/10-idealisation.md */
export const BodyIdealiseSchema = Schema.Struct({
  cmd: Schema.Literal("body.idealise"),
  as: Schema.Literals(["solid", "shell", "beam"]),
}).annotate({
  description:
    "Model the part as a solid, as shells (thin walls) or as beams (straight members). Setup items follow.",
})
export type BodyIdealise = typeof BodyIdealiseSchema.Type

export const IDEALISE_KIND = kindEntry({
  schema: BodyIdealiseSchema,
  available: false,
  noun: "a shell or beam model of the part",
  when: "Model a thin or slender part as shells or beams instead of a solid, for a faster solve.",
  examples: [{ cmd: "body.idealise", as: "shell" }],
})

export const IDEALISE_SETUP = [BodyIdealiseSchema] as const
