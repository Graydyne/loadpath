import { Schema } from "effect"
import { MESH_STUDY_REGIONS } from "../mesh-study"

/*
 * study.converge: a mesh-independence study of the up-to-date static results (spec 33). It
 * changes no setup and is not recorded in history, like study.sweep; its result is the summary
 * with `meshStudy` filled in, kept with the results.
 */

export const StudyConvergeSchema = Schema.Struct({
  cmd: Schema.Literal("study.converge"),
  region: Schema.optionalKey(
    Schema.Literals(MESH_STUDY_REGIONS).annotate({
      description:
        '"part" (default): scale the whole mesh; "peak": only a ball around the weakest spot (cheaper; no displacement band).',
    }),
  ),
  finer: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "true: solve two finer meshes instead of two coarser ones (default false; also used when the coarser ones would not be refined systematically).",
    }),
  ),
})
export type StudyConverge = typeof StudyConvergeSchema.Type
