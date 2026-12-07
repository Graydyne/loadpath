import { Schema } from "effect"
import { SampleNameSchema } from "../samples"

/*
 * Open a sample Loadpath ships: its part, and its ready-to-run study when it has one, copied into
 * the study folder first, so the study refers to files the person owns.
 */
export const StudySampleSchema = Schema.Struct({
  cmd: Schema.Literal("study.sample"),
  name: SampleNameSchema.annotate({ description: "The sample to open." }),
})

export type StudySample = typeof StudySampleSchema.Type
