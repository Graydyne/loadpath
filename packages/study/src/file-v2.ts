import { ANALYSIS_SCHEMAS, StoredMaterialAssignSchema, MeshSizeSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import type { StudyFileV3 } from "./file-v3"
import { CountersSchema, ItemSchema, RecordedSchema, TargetSchema } from "./model"

/*
 * Study file version 2: one item list, and static criteria at the top level (every study was
 * static). Read here and migrated on load; version 3 replaces `criteria` with `analysis`.
 */

export const StudyFileV2Schema = Schema.Struct({
  format: Schema.Literal("loadpath.study"),
  version: Schema.Literal(2),
  name: Schema.NullOr(Schema.String),
  geometry: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(["step", "solidcraft"]),
      path: Schema.String,
      sha256: Schema.String,
    }),
  ),
  selections: Schema.Array(Schema.Struct({ name: Schema.String, target: TargetSchema })),
  material: Schema.NullOr(StoredMaterialAssignSchema),
  items: Schema.Array(ItemSchema),
  mesh: Schema.Struct({ size: MeshSizeSchema }),
  criteria: ANALYSIS_SCHEMAS.static.fields.criteria,
  counters: CountersSchema,
  history: Schema.Array(RecordedSchema),
})
export type StudyFileV2 = typeof StudyFileV2Schema.Type

/** A version 2 file as version 3: its criteria become a static study's. */
export const migrateV2 = ({ criteria, ...file }: StudyFileV2): StudyFileV3 => ({
  ...file,
  version: 3,
  analysis: { type: "static", criteria },
})
