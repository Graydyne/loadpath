import type {
  Author,
  FaceId,
  FaceKind,
  GeometrySource,
  GravityLoad,
  HistoryEntry,
  ItemId,
  ItemKind,
  LoadAdd,
  MaterialAssign,
  MaterialId,
  MaterialProperties,
  MeshRefine,
  MeshSize,
  Quantity,
  Selector,
  SupportAdd,
  Vec3,
} from "@loadpath/contracts"
import type { LoadedGeometry } from "./features"

export type NonEmpty<A> = readonly [A, ...A[]]

/** What re-matching needs to recognise a face after the geometry changes. */
export interface FaceSignature {
  readonly kind: FaceKind
  readonly area: number
  readonly centroid: Vec3
  readonly normal?: Vec3
  readonly radius?: number
}

export interface FaceRef {
  readonly id: FaceId
  readonly fingerprint: string
  readonly signature: FaceSignature
}

/** One addressable thing in a target: a hole, a boss, a named planar face, or a single face. */
export interface Member {
  readonly label: string
  readonly faces: NonEmpty<FaceRef>
}

/**
 * "ok": resolved against the current geometry. "needs-confirmation": re-matched after a geometry
 * change but the best match was ambiguous or partial. "lost": nothing matched.
 */
export type TargetStatus = "ok" | "needs-confirmation" | "lost"

export interface Target {
  /** What the author wrote, kept for display and re-resolution. */
  readonly selector: Selector
  readonly members: NonEmpty<Member>
  readonly status: TargetStatus
}

export interface NamedSet {
  readonly name: string
  readonly target: Target
  /** Who last named the set. */
  readonly createdBy: Author
}

interface ItemBase {
  readonly id: ItemId
  readonly suppressed: boolean
  readonly createdBy: Author
}

export interface SupportItem extends ItemBase {
  readonly kind: "support"
  readonly command: SupportAdd
  readonly target: Target
}

export type TargetedLoad = Exclude<LoadAdd, GravityLoad>

export type LoadItem =
  | (ItemBase & { readonly kind: "load"; readonly command: TargetedLoad; readonly target: Target })
  | (ItemBase & { readonly kind: "load"; readonly command: GravityLoad; readonly target: null })

export interface RefinementItem extends ItemBase {
  readonly kind: "refine"
  readonly command: MeshRefine
  readonly target: Target
}

export type Item = SupportItem | LoadItem | RefinementItem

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
export type Recorded = HistoryEntry & { readonly sentence: string }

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

export interface Criteria {
  readonly targetSafetyFactor: number | null
  readonly maxDisplacement: Quantity<"length"> | null
}

export type Counters = Readonly<Record<ItemKind, number>>

/** The whole study. Immutable: every change returns a new value. */
export interface Study {
  readonly name: string | null
  readonly geometry: GeometryState
  readonly selections: readonly NamedSet[]
  readonly material: Material | null
  readonly supports: readonly SupportItem[]
  readonly loads: readonly LoadItem[]
  readonly mesh: { readonly size: MeshSize; readonly refinements: readonly RefinementItem[] }
  readonly criteria: Criteria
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
  supports: [],
  loads: [],
  mesh: { size: { preset: "auto" }, refinements: [] },
  criteria: { targetSafetyFactor: null, maxDisplacement: null },
  counters: { support: 0, load: 0, refine: 0 },
  history: [],
}

export const allItems = (study: Study): readonly Item[] => [
  ...study.supports,
  ...study.loads,
  ...study.mesh.refinements,
]

export const findItem = (study: Study, id: ItemId): Item | undefined =>
  allItems(study).find((item) => item.id === id)

export const targetFaces = (target: Target): readonly FaceId[] => [
  ...new Set(target.members.flatMap((m) => m.faces.map((f) => f.id))),
]

export const loadedGeometry = (study: Study): LoadedGeometry | null =>
  study.geometry.status === "loaded" ? study.geometry.geometry : null

/** The number the next item of this kind gets. Counters only grow, so deletes never reuse one. */
export const nextItemNumber = (study: Study, kind: Item["kind"]): number => study.counters[kind] + 1
