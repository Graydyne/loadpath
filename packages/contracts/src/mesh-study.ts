import { Schema } from "effect"

/*
 * A mesh-independence study (study.converge, docs/specs/loads-elements-results/33): the
 * verdict's numbers on three meshes made from one size field, the observed order of convergence,
 * and an error band from the Grid Convergence Index when the numbers support one (Roache 1994,
 * in the procedure of Celik et al. 2008). See docs/RESULTS-METHOD.md, "Mesh independence".
 */

/** The verdict numbers a mesh study converges, each read as the verdict reads it. */
export const MESH_STUDY_QUANTITIES = [
  "vonMises",
  "safetyFactor",
  "displacement",
  // A run with plasticity: the peak equivalent plastic strain, a fraction (PRD H10).
  "plasticStrain",
] as const
export type MeshStudyQuantityName = (typeof MESH_STUDY_QUANTITIES)[number]

/**
 * - "band": the change is steady and at the rate these elements converge: an error band is given.
 * - "independent": the changes are within the noise of re-meshing; no order, no band.
 * - "oscillating": the value went up then down (or down then up); no band.
 * - "diverging": the change grows as the mesh gets finer; the value has no mesh-independent limit.
 * - "notAsymptotic": the observed order is outside half to one and a half times the formal one.
 * - "unavailable": no three-mesh value could be made (the reason is in `message`).
 */
export const MESH_STUDY_STATUSES = [
  "band",
  "independent",
  "oscillating",
  "diverging",
  "notAsymptotic",
  "unavailable",
] as const
export type MeshStudyStatus = (typeof MESH_STUDY_STATUSES)[number]

/** Where the size field is scaled: the whole part, or only a ball around the weakest spot. */
export const MESH_STUDY_REGIONS = ["part", "peak"] as const
export type MeshStudyRegion = (typeof MESH_STUDY_REGIONS)[number]

const Positive = Schema.Finite.check(Schema.isGreaterThan(0))

/** One mesh of the study, finest first. */
export const MeshStudyMeshSchema = Schema.Struct({
  /** Effective element size, mm: (Σ element volume / N)^(1/3) over the measured region. */
  h: Positive,
  nodes: Schema.Int,
  elements: Schema.Int,
  /** The multiplier on the verdict mesh's size field (1 for the verdict mesh). */
  factor: Positive,
}).annotate({ identifier: "MeshStudyMesh" })
export type MeshStudyMesh = typeof MeshStudyMeshSchema.Type

const Values3 = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])

const quantityFields = {
  quantity: Schema.Literals(MESH_STUDY_QUANTITIES),
  /** In plain words: what it found, with the three values. */
  message: Schema.String,
}

/**
 * A quantity with an error band: its three values (fine first), the observed order, the GCI on
 * the fine mesh (a fraction, from min(order, formal order)), the extrapolated value and the band.
 */
const BandQuantitySchema = Schema.Struct({
  ...quantityFields,
  status: Schema.Literal("band"),
  values: Values3,
  order: Positive,
  gci: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  extrapolated: Schema.Finite,
  interval: Schema.Tuple([Schema.Finite, Schema.Finite]),
  /** Roache's GCI₃₂ / (r₂₁^p GCI₂₁): reported for those who expect it, not used to judge. */
  asymptoticRatio: Schema.NullOr(Schema.Finite),
})

/**
 * A quantity without a band: no interval and no GCI can be written here, so a band never appears
 * without its status. The order is set when one was computed (diverging or not asymptotic).
 */
const NoBandQuantitySchema = Schema.Struct({
  ...quantityFields,
  status: Schema.Literals(["independent", "oscillating", "diverging", "notAsymptotic"]),
  values: Values3,
  order: Schema.NullOr(Schema.Finite),
  gci: Schema.Null,
  extrapolated: Schema.Null,
  interval: Schema.Null,
  asymptoticRatio: Schema.Null,
})

/** A quantity no three values could be read for (no trusted peak, no yield strength). */
const UnavailableQuantitySchema = Schema.Struct({
  ...quantityFields,
  status: Schema.Literal("unavailable"),
  values: Schema.Array(Schema.Finite),
  order: Schema.Null,
  gci: Schema.Null,
  extrapolated: Schema.Null,
  interval: Schema.Null,
  asymptoticRatio: Schema.Null,
})

export const MeshStudyQuantitySchema = Schema.Union([
  BandQuantitySchema,
  NoBandQuantitySchema,
  UnavailableQuantitySchema,
]).annotate({ identifier: "MeshStudyQuantity" })
export type MeshStudyQuantity = typeof MeshStudyQuantitySchema.Type
export type BandQuantity = Extract<MeshStudyQuantity, { readonly status: "band" }>

/** An excluded (singular) region's own local peak on the three meshes, MPa. */
export const MeshStudyExcludedSchema = Schema.Struct({
  /** The region in words, as the singularity list names it. */
  region: Schema.String,
  values: Values3,
  status: Schema.Literals(MESH_STUDY_STATUSES),
  /** In plain words; flags a region that settles although it was excluded. */
  message: Schema.String,
}).annotate({ identifier: "MeshStudyExcluded" })
export type MeshStudyExcluded = typeof MeshStudyExcludedSchema.Type

export const MeshStudySchema = Schema.Struct({
  region: Schema.Literals(MESH_STUDY_REGIONS),
  /** "coarser": the verdict mesh and two coarser ones; "finer": it and two finer ones. */
  direction: Schema.Literals(["coarser", "finer"]),
  /** The three meshes, finest first; empty when the study was unavailable. */
  meshes: Schema.Array(MeshStudyMeshSchema),
  quantities: Schema.Array(MeshStudyQuantitySchema),
  excluded: Schema.Array(MeshStudyExcludedSchema),
  /** Why the study as a whole gave no numbers (and the coarser meshes were refused); else null. */
  reason: Schema.NullOr(Schema.String),
  /** Time spent on the two extra meshes, ms: meshing and solving. */
  timings: Schema.Struct({ meshMs: Schema.Finite, solveMs: Schema.Finite }),
}).annotate({ identifier: "MeshStudy" })
export type MeshStudy = typeof MeshStudySchema.Type
