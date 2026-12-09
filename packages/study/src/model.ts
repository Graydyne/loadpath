import {
  type AnalysisSettings,
  type CriteriaOf,
  type Author,
  type ItemKind,
  type LengthUnit,
  type MaterialAssign,
  type MaterialId,
  type MaterialProperties,
  type MeshSize,
  AuthorSchema,
  BeamSetSchema,
  BodyLoadSchema,
  ConnectorAddSchema,
  ContactSetSchema,
  FACE_KINDS,
  FaceIdSchema,
  HistoryEntrySchema,
  ITEM_KINDS,
  ItemIdSchema,
  MeshRefineBallSchema,
  MeshRefineFacesSchema,
  ShellSetSchema,
  TargetSelectorSchema,
  TargetedLoadSchema,
  SupportAddSchema,
  ThermalAddSchema,
  TARGET_STATUSES,
  Vec3Schema,
  type FaceId,
  type GeometrySource,
  type ItemId,
  type UpAxis,
} from "@loadpath/contracts"
import { Schema, SchemaGetter } from "effect"
import { ANALYSIS_KIND } from "./analysis-kinds"
import type { LoadedGeometry } from "./features"
import { wasOfMembers } from "./target-words"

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

/** Faces a re-matched target could be on, with their similarity to what it was on (0..1). */
export const CandidateSchema = Schema.Struct({
  faces: Schema.NonEmptyArray(FaceIdSchema),
  score: Schema.Finite,
})
export type Candidate = typeof CandidateSchema.Type

/** What the author wrote, kept for display and re-resolution. */
const SelectorField = TargetSelectorSchema
const MembersField = Schema.NonEmptyArray(MemberSchema)

/**
 * Where a target is. Only a target that waits for confirmation has candidates, and only a target
 * that lost or may have lost its faces says, in words, what it was on (`was`), so a check can
 * name it and the app can offer the choices.
 * - "ok": on `members`, resolved against the current geometry;
 * - "needs-confirmation": re-matched after a geometry change without certainty; `members` is the
 *   best guess, `candidates` every choice (the guess first), and `study.run` refuses until
 *   `selection.confirm` settles it;
 * - "lost": nothing matched; `members` keeps the old faces, for the record.
 */
const TargetTypeSchema = Schema.Union([
  Schema.Struct({ selector: SelectorField, status: Schema.Literal("ok"), members: MembersField }),
  Schema.Struct({
    selector: SelectorField,
    status: Schema.Literal("needs-confirmation"),
    members: MembersField,
    was: Schema.String,
    candidates: Schema.NonEmptyArray(CandidateSchema),
  }),
  Schema.Struct({
    selector: SelectorField,
    status: Schema.Literal("lost"),
    members: MembersField,
    was: Schema.String,
  }),
])

/** As files store a target: files written before re-match reviews carry no `was` or candidates. */
const StoredTargetSchema = Schema.Struct({
  selector: SelectorField,
  status: Schema.Literals(TARGET_STATUSES),
  members: MembersField,
  was: Schema.optionalKey(Schema.String),
  candidates: Schema.optionalKey(Schema.NonEmptyArray(CandidateSchema)),
})

/** A target as stored by any file version: what an older file lacks is made from its members. */
export const targetOfStored = (
  stored: typeof StoredTargetSchema.Type,
): typeof TargetTypeSchema.Type => {
  const { selector, members } = stored
  if (stored.status === "ok") return { selector, members, status: "ok" }
  const was = stored.was ?? wasOfMembers(members)
  if (stored.status === "lost") return { selector, members, status: "lost", was }
  const candidates = stored.candidates ?? [{ faces: membersFaces(members), score: 0 }]
  return { selector, members, status: "needs-confirmation", was, candidates }
}

export const TargetSchema = StoredTargetSchema.pipe(
  Schema.decodeTo(Schema.toType(TargetTypeSchema), {
    decode: SchemaGetter.transform(targetOfStored),
    encode: SchemaGetter.transform((target) => target),
  }),
)
export type Target = typeof TargetSchema.Type
export type TargetOf<S extends TargetStatus> = Extract<Target, { readonly status: S }>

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
const TargetedLoadItemSchema = Schema.Struct({
  ...itemSchema("load", TargetedLoadSchema, TargetSchema).fields,
  /**
   * The faces a direction taken from the part ({"normal": …}, {"along": …}) is on, re-matched
   * like `target`. Present exactly when the command's direction is such a reference
   * (`withReference` in apply.ts makes every load item).
   */
  reference: Schema.optionalKey(TargetSchema),
})
/** A load on the whole part (gravity, spin, a temperature) has no target; nor has refinement inside a ball. */
const BodyLoadItemSchema = itemSchema("load", BodyLoadSchema, Schema.Null)
const FacesRefineItemSchema = itemSchema("refine", MeshRefineFacesSchema, TargetSchema)
const BallRefineItemSchema = itemSchema("refine", MeshRefineBallSchema, Schema.Null)

/*
 * Items of the kinds declared ahead of their builds (each spec folder's 00): the tree, history, undo,
 * item.update, item.remove and item.suppress handle them already, and every command that would
 * make one is refused with KindNotAvailable until its spec lands. A connection or connector joins
 * two or more targets, each re-matched like any other; its `target` is null.
 */
const ThermalItemSchema = itemSchema("thermal", ThermalAddSchema, Schema.NullOr(TargetSchema))
const ContactItemSchema = Schema.Struct({
  ...itemSchema("contact", ContactSetSchema, Schema.Null).fields,
  targets: Schema.Array(TargetSchema),
})
const ConnectorItemSchema = Schema.Struct({
  ...itemSchema("connector", ConnectorAddSchema, Schema.Null).fields,
  targets: Schema.Array(TargetSchema),
})
const ShellItemSchema = itemSchema("shell", ShellSetSchema, Schema.NullOr(TargetSchema))
const BeamItemSchema = itemSchema("beam", BeamSetSchema, Schema.NullOr(TargetSchema))

/** A study item: the command that made it plus the faces it resolved to. */
export const ItemSchema = Schema.Union([
  SupportItemSchema,
  TargetedLoadItemSchema,
  BodyLoadItemSchema,
  ThermalItemSchema,
  ContactItemSchema,
  ConnectorItemSchema,
  FacesRefineItemSchema,
  BallRefineItemSchema,
  ShellItemSchema,
  BeamItemSchema,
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
 * A material for some bodies. `target` has one member per body, each that body's every face, so
 * it is re-matched like any target and a body leaves it by losing its member.
 */
export interface BodyMaterial {
  readonly target: Target
  readonly material: Material
}

/**
 * The study's materials: one for every body without its own (`default`), and each body's own.
 * No body is in two entries of `bodies`; `materialOfBody` (bodies.ts) is the one lookup.
 */
export interface Materials {
  readonly default: Material | null
  readonly bodies: readonly BodyMaterial[]
}

export const NO_MATERIALS: Materials = { default: null, bodies: [] }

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
  /** Which model axis the view treats as up: detected on import, changed by study.set up. */
  readonly up: UpAxis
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
export type Counters = { readonly [K in ItemKind]: number }

const LATER = Schema.optionalKey(Count)
/**
 * The counters as a study file stores them: the first three always, a later kind's only once it
 * is used, so a study without such items writes the bytes it always wrote (format v3).
 */
export const CountersSchema = Schema.Struct({
  support: Count,
  load: Count,
  refine: Count,
  thermal: LATER,
  contact: LATER,
  connector: LATER,
  shell: LATER,
  beam: LATER,
})
export type StoredCounters = typeof CountersSchema.Type

const NO_COUNTERS: Counters = {
  support: 0,
  load: 0,
  thermal: 0,
  contact: 0,
  connector: 0,
  refine: 0,
  shell: 0,
  beam: 0,
}

/** Counters as a file stored them, with a kind it does not mention at 0. */
export const countersOfStored = (stored: StoredCounters): Counters => ({
  ...NO_COUNTERS,
  ...stored,
})

/** Counters as a file stores them: a later kind left out while it is 0. */
export const storedCounters = (c: Counters): StoredCounters => ({
  support: c.support,
  load: c.load,
  refine: c.refine,
  ...(c.thermal === 0 ? {} : { thermal: c.thermal }),
  ...(c.contact === 0 ? {} : { contact: c.contact }),
  ...(c.connector === 0 ? {} : { connector: c.connector }),
  ...(c.shell === 0 ? {} : { shell: c.shell }),
  ...(c.beam === 0 ? {} : { beam: c.beam }),
})

/** The whole study. Immutable: every change returns a new value. */
export interface Study {
  readonly name: string | null
  readonly geometry: GeometryState
  readonly selections: readonly NamedSet[]
  readonly materials: Materials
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
  materials: NO_MATERIALS,
  items: [],
  mesh: { size: { preset: "auto" } },
  analysis: ANALYSIS_KIND.static.defaults,
  counters: NO_COUNTERS,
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

/** Every face of some members, each once, in order. */
export const membersFaces = (members: NonEmpty<Member>): NonEmpty<FaceId> => {
  const first = members[0].faces[0].id
  const rest = new Set(members.flatMap((m) => m.faces.map((f) => f.id)))
  rest.delete(first)
  return [first, ...rest]
}

export const targetFaces = (target: Target): readonly FaceId[] => membersFaces(target.members)

export const loadedGeometry = (study: Study): LoadedGeometry | null =>
  study.geometry.status === "loaded" ? study.geometry.geometry : null

/**
 * The unit the study's part file is read in, when geometry.import asked for one instead of the
 * file's own: from the import that set the geometry, so a study reopened from its file reads the
 * part the same way (spec 51 §5). Meshing reads the file again with it.
 */
export const partUnits = (study: Study): LengthUnit | undefined => {
  if (study.geometry.status === "loaded") return study.geometry.geometry.index.source.readAs
  const last = study.history.findLast((h) => h.cmd.cmd === "geometry.import")?.cmd
  return last?.cmd === "geometry.import" ? last.units : undefined
}

/** The number the next item of this kind gets. Counters only grow, so deletes never reuse one. */
export const nextItemNumber = (study: Study, kind: Item["kind"]): number => study.counters[kind] + 1
