import {
  ANALYSIS_SCHEMAS,
  AuthorSchema,
  BearingLoadSchema,
  FaceIdSchema,
  ForceLoadSchema,
  GravityLoadSchema,
  HistoryEntrySchema,
  ItemIdSchema,
  StoredMaterialAssignSchema,
  MeshRefineBallSchema,
  MeshRefineFacesSchema,
  MeshSizeSchema,
  PressureLoadSchema,
  RemoteLoadSchema,
  SelectorSchema,
  SupportAddSchema,
  Vec3Schema,
} from "@loadpath/contracts"
import { Schema } from "effect"
import { describeCommand } from "./describe"
import type { StudyFileV2 } from "./file-v2"
import {
  CountersSchema,
  type FaceRef,
  type Item,
  type Target,
  mapNonEmpty,
  targetOfStored,
} from "./model"

/*
 * Study file version 1, read only to migrate it: supports, loads and refinements in three lists,
 * face signatures flattened into each face. Frozen: change file.ts, never this.
 */

const faceRef = <K extends Schema.Top, F extends Schema.Struct.Fields>(kind: K, shape: F) =>
  Schema.Struct({
    id: FaceIdSchema,
    fingerprint: Schema.String,
    kind,
    area: Schema.Finite,
    centroid: Vec3Schema,
    ...shape,
  })

const FaceRefV1 = Schema.Union([
  faceRef(Schema.Literal("plane"), { normal: Vec3Schema }),
  faceRef(Schema.Literals(["cylinder", "sphere"]), { radius: Schema.Finite }),
  faceRef(Schema.Literals(["cone", "torus", "bspline", "other"]), {}),
])

const TargetV1 = Schema.Struct({
  selector: SelectorSchema,
  status: Schema.Literals(["ok", "needs-confirmation", "lost"]),
  members: Schema.NonEmptyArray(
    Schema.Struct({ label: Schema.String, faces: Schema.NonEmptyArray(FaceRefV1) }),
  ),
})

const itemV1 = <C extends Schema.Top, T extends Schema.Top>(command: C, target: T) =>
  Schema.Struct({
    id: ItemIdSchema,
    command,
    target,
    suppressed: Schema.Boolean,
    createdBy: AuthorSchema,
  })

export const StudyFileV1Schema = Schema.Struct({
  format: Schema.Literal("loadpath.study"),
  version: Schema.Literal(1),
  name: Schema.NullOr(Schema.String),
  geometry: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(["step", "solidcraft"]),
      path: Schema.String,
      sha256: Schema.String,
    }),
  ),
  selections: Schema.Array(Schema.Struct({ name: Schema.String, target: TargetV1 })),
  material: Schema.NullOr(StoredMaterialAssignSchema),
  supports: Schema.Array(itemV1(SupportAddSchema, TargetV1)),
  loads: Schema.Array(
    Schema.Union([
      itemV1(
        Schema.Union([ForceLoadSchema, PressureLoadSchema, BearingLoadSchema, RemoteLoadSchema]),
        TargetV1,
      ),
      itemV1(GravityLoadSchema, Schema.Null),
    ]),
  ),
  mesh: Schema.Struct({
    size: MeshSizeSchema,
    refinements: Schema.Array(
      Schema.Union([
        itemV1(MeshRefineFacesSchema, TargetV1),
        itemV1(MeshRefineBallSchema, Schema.Null),
      ]),
    ),
  }),
  criteria: ANALYSIS_SCHEMAS.static.fields.criteria,
  counters: CountersSchema,
  history: Schema.Array(HistoryEntrySchema),
})
type StudyFileV1 = typeof StudyFileV1Schema.Type

const faceRefFromV1 = ({ id, fingerprint, ...signature }: typeof FaceRefV1.Type): FaceRef => ({
  id,
  fingerprint,
  signature,
})

const targetFromV1 = (t: typeof TargetV1.Type): Target =>
  targetOfStored({
    selector: t.selector,
    status: t.status,
    members: mapNonEmpty(t.members, (m) => ({
      label: m.label,
      faces: mapNonEmpty(m.faces, faceRefFromV1),
    })),
  })

/**
 * A version 1 file as version 2: one item list in tree order (supports, loads, refinements),
 * each item tagged with its kind, and a sentence for history entries saved without one.
 */
export const migrateV1 = (file: StudyFileV1): StudyFileV2 => {
  const items: Item[] = [
    ...file.supports.map((s): Item => ({ ...s, kind: "support", target: targetFromV1(s.target) })),
    ...file.loads.map((l): Item =>
      l.target === null
        ? { ...l, kind: "load", target: null }
        : { ...l, kind: "load", target: targetFromV1(l.target) },
    ),
    ...file.mesh.refinements.map((r): Item =>
      r.target === null
        ? { ...r, kind: "refine", target: null }
        : { ...r, kind: "refine", target: targetFromV1(r.target) },
    ),
  ]
  return {
    format: file.format,
    version: 2,
    name: file.name,
    geometry: file.geometry,
    selections: file.selections.map((s) => ({ name: s.name, target: targetFromV1(s.target) })),
    material: file.material,
    items,
    mesh: { size: file.mesh.size },
    criteria: file.criteria,
    counters: file.counters,
    history: file.history.map((e) => ({ ...e, sentence: e.sentence ?? describeCommand(e.cmd) })),
  }
}
