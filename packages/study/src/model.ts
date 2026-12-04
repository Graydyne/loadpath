import {
  type AnalysisSettings,
  type CriteriaOf,
  type Author,
  type ItemKind,
  type MaterialAssign,
  type MaterialId,
  type MaterialProperties,
  type MeshSize,
  AuthorSchema,
  BearingLoadSchema,
  FACE_KINDS,
  FaceIdSchema,
  ForceLoadSchema,
  GravityLoadSchema,
  HistoryEntrySchema,
  ITEM_KINDS,
  ItemIdSchema,
  MeshRefineBallSchema,
  MeshRefineFacesSchema,
  PressureLoadSchema,
  RemoteLoadSchema,
  SelectorSchema,
  SupportAddSchema,
  TARGET_STATUSES,
  Vec3Schema,
  type FaceId,
  type GeometrySource,
  type ItemId,
} from "@loadpath/contracts"
import { Schema } from "effect"
import { ANALYSIS_KIND } from "./analysis-kinds"
import type { LoadedGeometry } from "./features"

/*
 * The study's stored parts are schemas, so the study file (file.ts) is these schemas composed,
 * not a second description of the same shapes.
 */

export type NonEmpty<A> = readonly [A, ...A[]]

const OTHER_FACE_KINDS = FACE_KINDS.filter(
  (k): k is Exclude<(typeof FACE_KINDS)[number], "plane" | "cylinder" | "sphere"> =>
    k !== "plane" && k !== "cylinder" && k !== "sphere",
)

const signature = <K extends Schema.Top, F extends Schema.Struct.Fields>(kind: K, shape: F) =>
  Schema.Struct({ kind, area: Schema.Finite, centroid: Vec3Schema, ...shape })

/**
 * What re-matching needs to recognise a face after the geometry changes: size and place, plus
 * the normal of a plane and the radius of a cylinder or sphere.
 */
export const MatchSignatureSchema = Schema.Union([
  signature(Schema.Literal("plane"), { normal: Vec3Schema }),
  signature(Schema.Literals(["cylinder", "sphere"]), { radius: Schema.Finite }),
  signature(Schema.Literals(OTHER_FACE_KINDS), {}),
])
export type MatchSignature = typeof MatchSignatureSchema.Type

export const FaceRefSchema = Schema.Struct({
  id: FaceIdSchema,
  fingerprint: Schema.String,
  signature: MatchSignatureSchema,
})
export type FaceRef = typeof FaceRefSchema.Type

/** One addressable thing in a target: a hole, a boss, a named planar face, or a single face. */
export const MemberSchema = Schema.Struct({
  label: Schema.String,
  faces: Schema.NonEmptyArray(FaceRefSchema),
})
export type Member = typeof MemberSchema.Type

/**
 * "ok": resolved against the current geometry. "needs-confirmation": re-matched after a geometry
 * change but the best match was ambiguous or partial. "lost": nothing matched.
 */
export type TargetStatus = (typeof TARGET_STATUSES)[number]

export const TargetSchema = Schema.Struct({
  /** What the author wrote, kept for display and re-resolution. */
  selector: SelectorSchema,
  status: Schema.Literals(TARGET_STATUSES),
  members: Schema.NonEmptyArray(MemberSchema),
})
export type Target = typeof TargetSchema.Type

export interface NamedSet {
  readonly name: string
  readonly target: Target
  /** Who last named the set. */
  readonly createdBy: Author
}

const itemSchema = <K extends ItemKind, C extends Schema.Top, T extends Schema.Top>(
  kind: K,
  command: C,
  target: T,
) =>
  Schema.Struct({
    id: ItemIdSchema,
    kind: Schema.Literal(kind),
    command,
    target,
    suppressed: Schema.Boolean,
    createdBy: AuthorSchema,
  })

const SupportItemSchema = itemSchema("support", SupportAddSchema, TargetSchema)
const TargetedLoadItemSchema = itemSchema(
  "load",
  Schema.Union([ForceLoadSchema, PressureLoadSchema, BearingLoadSchema, RemoteLoadSchema]),
  TargetSchema,
)
/** Gravity has no target; nor has refinement inside a ball. */
const GravityItemSchema = itemSchema("load", GravityLoadSchema, Schema.Null)
const FacesRefineItemSchema = itemSchema("refine", MeshRefineFacesSchema, TargetSchema)
const BallRefineItemSchema = itemSchema("refine", MeshRefineBallSchema, Schema.Null)

/** A support, load or mesh control: the command that made it plus the faces it resolved to. */
export const ItemSchema = Schema.Union([
  SupportItemSchema,
  TargetedLoadItemSchema,
  GravityItemSchema,
  FacesRefineItemSchema,
  BallRefineItemSchema,
])
export type Item = typeof ItemSchema.Type
export type ItemOf<K extends ItemKind> = Extract<Item, { readonly kind: K }>
export type SupportItem = ItemOf<"support">
export type LoadItem = ItemOf<"load">
export type RefinementItem = ItemOf<"refine">

export interface Material {
  readonly command: MaterialAssign
  readonly properties: MaterialProperties
  /** Library id, or null for a custom material. */
  readonly id: MaterialId | null
  readonly createdBy: Author
}

/**
 * A history entry as the study keeps it: always with the sentence written when it was applied
 * (study files from before sentences get one on load).
 */
export const RecordedSchema = Schema.Struct({
  ...HistoryEntrySchema.fields,
  sentence: Schema.String,
})
export type Recorded = typeof RecordedSchema.Type

export interface StudyGeometrySource {
  readonly kind: GeometrySource["kind"]
  /** Path as the author gave it (relative to the study file when possible). */
  readonly path: string
  readonly sha256: string
}

/**
 * "detached": the study names a geometry file (e.g. just opened from disk) that has not been
 * loaded yet; targets keep their stored faces until `attachGeometry` re-matches them.
 */
export type GeometryState =
  | { readonly status: "none" }
  | { readonly status: "detached"; readonly source: StudyGeometrySource }
  | {
      readonly status: "loaded"
      readonly source: StudyGeometrySource
      readonly geometry: LoadedGeometry
    }

/** A static study's pass/fail criteria: what the static verdict judges by. */
export type StaticCriteria = CriteriaOf<"static">

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** Last number used per item kind, so ids are never reused within a study. */
export const CountersSchema = Schema.Struct({ support: Count, load: Count, refine: Count })
export type Counters = typeof CountersSchema.Type

/** The whole study. Immutable: every change returns a new value. */
export interface Study {
  readonly name: string | null
  readonly geometry: GeometryState
  readonly selections: readonly NamedSet[]
  readonly material: Material | null
  /** Supports, then loads, then mesh controls, each kind in creation order: the tree's order. */
  readonly items: readonly Item[]
  readonly mesh: { readonly size: MeshSize }
  /** The analysis type, its settings and its own pass/fail criteria. */
  readonly analysis: AnalysisSettings
  /** Last number used per item kind, so ids are never reused within a study. */
  readonly counters: Counters
  /** Applied mutating commands leading to this state, oldest first. */
  readonly history: readonly Recorded[]
}

export const emptyStudy: Study = {
  name: null,
  geometry: { status: "none" },
  selections: [],
  material: null,
  items: [],
  mesh: { size: { preset: "auto" } },
  analysis: ANALYSIS_KIND.static.defaults,
  counters: { support: 0, load: 0, refine: 0 },
  history: [],
}

export const itemsOf = <K extends ItemKind>(study: Study, kind: K): readonly ItemOf<K>[] =>
  study.items.filter((i): i is ItemOf<K> => i.kind === kind)

/** `f` over a non-empty list, keeping it non-empty. */
export const mapNonEmpty = <A, B>(list: NonEmpty<A>, f: (a: A) => B): NonEmpty<B> => [
  f(list[0]),
  ...list.slice(1).map(f),
]

/**
 * `items` with `added` in tree order: after the last item of its kind or of a kind before it.
 * Every insertion goes through here, so `Study.items` stays grouped by kind.
 */
export const insertItem = (items: readonly Item[], added: Item): readonly Item[] => {
  const rank = ITEM_KINDS.indexOf(added.kind)
  const at = items.findLastIndex((i) => ITEM_KINDS.indexOf(i.kind) <= rank) + 1
  return [...items.slice(0, at), added, ...items.slice(at)]
}

export const findItem = (study: Study, id: ItemId): Item | undefined =>
  study.items.find((item) => item.id === id)

export const targetFaces = (target: Target): readonly FaceId[] => [
  ...new Set(target.members.flatMap((m) => m.faces.map((f) => f.id))),
]

export const loadedGeometry = (study: Study): LoadedGeometry | null =>
  study.geometry.status === "loaded" ? study.geometry.geometry : null

/** The number the next item of this kind gets. Counters only grow, so deletes never reuse one. */
export const nextItemNumber = (study: Study, kind: Item["kind"]): number => study.counters[kind] + 1
