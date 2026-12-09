import {
  AnalysisSettingsSchema,
  MeshSizeSchema,
  StoredMaterialAssignSchema,
  UpAxisSchema,
} from "@loadpath/contracts"
import { Schema } from "effect"
import type { StudyFile } from "./file"
import { CountersSchema, ItemSchema, RecordedSchema, TargetSchema } from "./model"

/*
 * Study file version 3: one material for the whole part. Read here and migrated on load; version 4
 * keeps `materials`, a default plus each body's own (assemblies spec 01). A version 3 study opens
 * with exactly the behaviour it had: its material is every body's.
 */

export const StudyFileV3Schema = Schema.Struct({
  format: Schema.Literal("loadpath.study"),
  version: Schema.Literal(3),
  name: Schema.NullOr(Schema.String),
  geometry: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(["step", "solidcraft"]),
      path: Schema.String,
      sha256: Schema.String,
      up: Schema.optionalKey(UpAxisSchema),
    }),
  ),
  selections: Schema.Array(Schema.Struct({ name: Schema.String, target: TargetSchema })),
  material: Schema.NullOr(StoredMaterialAssignSchema),
  items: Schema.Array(ItemSchema),
  mesh: Schema.Struct({ size: MeshSizeSchema }),
  analysis: AnalysisSettingsSchema,
  counters: CountersSchema,
  history: Schema.Array(RecordedSchema),
})
export type StudyFileV3 = typeof StudyFileV3Schema.Type

/** A version 3 file as version 4: its one material is the default for every body. */
export const migrateV3 = ({ material, ...file }: StudyFileV3): StudyFile => ({
  ...file,
  version: 4,
  materials: { default: material, bodies: [] },
})
