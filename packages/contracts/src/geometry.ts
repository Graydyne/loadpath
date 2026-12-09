import { Brand, Result, Schema } from "effect"
import type { SuggestAnnotations } from "./decode"
import { type LoadpathError, loadpathError } from "./errors"
import { formatKey, formatVector } from "./format"
import { BodyIdSchema, EdgeIdSchema, FaceIdSchema } from "./ids"
import { ImportReportSchema } from "./import-report"
import { DeclaredUnitSchema, LengthUnitSchema } from "./length-units"
import { hasKey, parsedCodec } from "./schema-util"

export type Vec3 = readonly [number, number, number]

export const Vec3Schema = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]).annotate({
  identifier: "Vec3",
  description: "A point or vector [x, y, z]; coordinates in mm.",
  examples: [[0, 0, 50]],
})

/** A vector of length 1. Only {@link normalise}, {@link axisVector} and the Direction schema make one. */
export type UnitVec3 = Vec3 & Brand.Brand<"UnitVec3">
const unitVec3 = Brand.nominal<UnitVec3>()

export const vecLength = (v: Vec3): number => Math.hypot(v[0], v[1], v[2])
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const distance = (a: Vec3, b: Vec3): number => vecLength(sub(a, b))

/** Normalise a vector; null for a (near) zero vector, which has no direction. */
export const normalise = (v: Vec3): UnitVec3 | null => {
  const length = vecLength(v)
  if (!(length > 1e-12)) return null
  return unitVec3([v[0] / length, v[1] / length, v[2] / length])
}

/** The opposite direction: still of length 1. */
export const negateUnit = (v: UnitVec3): UnitVec3 => unitVec3([-v[0], -v[1], -v[2]])

export const AXIS_LABELS = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const
export type AxisLabel = (typeof AXIS_LABELS)[number]

const AXIS_VECTORS: Readonly<Record<AxisLabel, UnitVec3>> = {
  "+X": unitVec3([1, 0, 0]),
  "-X": unitVec3([-1, 0, 0]),
  "+Y": unitVec3([0, 1, 0]),
  "-Y": unitVec3([0, -1, 0]),
  "+Z": unitVec3([0, 0, 1]),
  "-Z": unitVec3([0, 0, -1]),
}

export const axisVector = (label: AxisLabel): UnitVec3 => AXIS_VECTORS[label]

/** A unit direction. `label` is kept when the author wrote an axis such as "-Z". */
export interface Direction {
  readonly vector: UnitVec3
  readonly label: AxisLabel | null
}

const isAxisLabel = (s: string): s is AxisLabel => (AXIS_LABELS as readonly string[]).includes(s)

const directionError = (input: string) =>
  loadpathError(
    "DirectionInvalid",
    `${input} is not a direction.`,
    'Write an axis ("+X", "-X", "+Y", "-Y", "+Z", "-Z") or a non-zero vector like [0, 0, -1].',
  )

export const parseDirection = (input: string | Vec3): Result.Result<Direction, LoadpathError> => {
  if (typeof input === "string") {
    const upper = input.trim().toUpperCase().replace("−", "-")
    const label = upper.length === 1 ? `+${upper}` : upper
    return isAxisLabel(label)
      ? Result.succeed({ vector: axisVector(label), label })
      : Result.fail(directionError(JSON.stringify(input)))
  }
  const vector = normalise(input)
  return vector === null
    ? Result.fail(
        loadpathError(
          "DirectionInvalid",
          `[${input.join(", ")}] is a zero vector, so it has no direction.`,
          'Give a non-zero vector such as [0, 0, -1], or an axis like "-Z".',
        ),
      )
    : Result.succeed({ vector, label: null })
}

const DIRECTION_WORDS: Readonly<Record<string, AxisLabel>> = {
  up: "+Z",
  upward: "+Z",
  upwards: "+Z",
  down: "-Z",
  downward: "-Z",
  downwards: "-Z",
}

/** "down" is refused (Loadpath never guesses), with the axis it is in the app's Z-up view. */
export const DIRECTION_HINTS: SuggestAnnotations = {
  suggest: (input) => DIRECTION_WORDS[input.trim().toLowerCase()],
  fixFor: (input) => {
    const axis = DIRECTION_WORDS[input.trim().toLowerCase()]
    return axis === undefined
      ? undefined
      : `Write the axis: "${input}" is "${axis}" when Z is up, as Loadpath draws the part.`
  },
}

/**
 * A direction written as numbers: an axis or a vector. Gravity, queries and expectations take only
 * this; loads also take a reference to the part (`DirectionSchema` in direction.ts).
 */
export const FixedDirectionSchema = parsedCodec(
  Schema.Union([Schema.Literals(AXIS_LABELS), Vec3Schema]).annotate({
    expected: 'an axis "+X", "-X", "+Y", "-Y", "+Z", "-Z" or a non-zero vector [x, y, z]',
    description:
      'Direction: an axis "+X", "-X", "+Y", "-Y", "+Z", "-Z", or a vector [x, y, z] (normalised; zero rejected).',
    examples: ["-Z", [0, -0.6, -0.8]],
    ...DIRECTION_HINTS,
  }),
  {
    identifier: "Direction",
    is: hasKey<Direction>("vector"),
    parse: parseDirection,
    format: (d): AxisLabel | Vec3 => d.label ?? [d.vector[0], d.vector[1], d.vector[2]],
  },
)

/** Format a direction for people: "−Z" or "(0.6, 0, −0.8)". */
export const formatDirection = (d: Direction): string =>
  d.label !== null ? d.label.replace("-", "−") : formatVector(d.vector)

// ---------------------------------------------------------------------------------------------
// Ids

export type { BodyId, EdgeId, FaceId } from "./ids"
export { BodyIdSchema, EdgeIdSchema, FaceIdSchema } from "./ids"
/** A study item (support, load, refinement): "support-1", "load-2", "refine-1". */
export type ItemId = string & Brand.Brand<"ItemId">

/**
 * Every kind of study item, in the study tree's order (items are stored grouped by kind; insertItem
 * ranks by this list). Declared once for all three spec folders: thermal boundaries
 * (study-types/04), connections and connectors (assemblies), shells and beams
 * (loads-elements-results/11, 14). A kind this build cannot apply is refused when it is added.
 */
export const ITEM_KINDS = [
  "support",
  "load",
  "thermal",
  "contact",
  "connector",
  "refine",
  "shell",
  "beam",
] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export const ItemIdSchema = Schema.String.check(
  Schema.isPattern(new RegExp(`^(${ITEM_KINDS.join("|")})-[1-9][0-9]*$`), {
    message: 'Give an item id such as "load-2" or the item\'s name; see the study tree.',
  }),
)
  .pipe(Schema.brand("ItemId"))
  .annotate({
    description: 'An item id such as "load-2", or the item\'s name (both in the study tree).',
  })

export const makeItemId = (kind: ItemKind, n: number): ItemId => ItemIdSchema.make(`${kind}-${n}`)

/** The kind an item id names: "load-2" is a load. */
export const itemIdKind = (id: ItemId): ItemKind => {
  const kind = ITEM_KINDS.find((k) => id.startsWith(`${k}-`))
  // ItemIdSchema admits only "<kind>-<n>", so an id without a kind is a bug.
  if (kind === undefined) throw new Error(`"${id}" is not an item id.`)
  return kind
}

// ---------------------------------------------------------------------------------------------
// Geometry index (produced by the mesher adapter on import)

export const BoxSchema = Schema.Struct({ min: Vec3Schema, max: Vec3Schema })
export type Box = typeof BoxSchema.Type

export const FACE_KINDS = [
  "plane",
  "cylinder",
  "cone",
  "sphere",
  "torus",
  "bspline",
  "other",
] as const
export type FaceKind = (typeof FACE_KINDS)[number]

export const AxisSchema = Schema.Struct({ origin: Vec3Schema, direction: Vec3Schema })
export type Axis = typeof AxisSchema.Type

/** What every face kind has: its size and place. */
const placed = { area: Schema.Finite, centroid: Vec3Schema }

/** A face's identity within one import, and its neighbourhood. */
const identity = {
  id: FaceIdSchema,
  bbox: BoxSchema,
  adjacent: Schema.Array(FaceIdSchema),
  /**
   * The face's name in the CAD system that exported it, when the file carries one (STEP
   * ADVANCED_FACE names). Stable across that system's rebuilds, so it re-matches first.
   */
  persistentName: Schema.optionalKey(Schema.String),
}

/** Kind-specific geometry, one entry per surface type the mesher emits. */
const shapes = {
  /** `normal`: outward unit normal. */
  plane: { kind: Schema.Literal("plane"), normal: Vec3Schema },
  /** `axis.direction` is a unit vector with its largest component positive. `concave`: a hole. */
  cylinder: {
    kind: Schema.Literal("cylinder"),
    axis: AxisSchema,
    radius: Schema.Finite,
    concave: Schema.Boolean,
  },
  cone: { kind: Schema.Literal("cone"), axis: AxisSchema, concave: Schema.Boolean },
  sphere: { kind: Schema.Literal("sphere"), radius: Schema.Finite, concave: Schema.Boolean },
  torus: { kind: Schema.Literal("torus") },
  /** Spline and other surfaces: nothing beyond size and place is known. */
  freeform: { kind: Schema.Literals(["bspline", "other"]) },
} as const

/**
 * What a face is, independent of which import produced it: its kind, size, place and
 * kind-specific geometry. The input to {@link fingerprintOf}.
 */
export const FaceSignatureSchema = Schema.Union([
  Schema.Struct({ ...shapes.plane, ...placed }),
  Schema.Struct({ ...shapes.cylinder, ...placed }),
  Schema.Struct({ ...shapes.cone, ...placed }),
  Schema.Struct({ ...shapes.sphere, ...placed }),
  Schema.Struct({ ...shapes.torus, ...placed }),
  Schema.Struct({ ...shapes.freeform, ...placed }),
]).annotate({ identifier: "FaceSignature" })
export type FaceSignature = typeof FaceSignatureSchema.Type

/** A face as the mesher's helper reports it: everything but the fingerprint, which TS makes. */
export const FaceDraftSchema = Schema.Union([
  Schema.Struct({ ...shapes.plane, ...placed, ...identity }),
  Schema.Struct({ ...shapes.cylinder, ...placed, ...identity }),
  Schema.Struct({ ...shapes.cone, ...placed, ...identity }),
  Schema.Struct({ ...shapes.sphere, ...placed, ...identity }),
  Schema.Struct({ ...shapes.torus, ...placed, ...identity }),
  Schema.Struct({ ...shapes.freeform, ...placed, ...identity }),
]).annotate({ identifier: "FaceDraft" })
export type FaceDraft = typeof FaceDraftSchema.Type

/** `fingerprintOf` the face's signature; equal fingerprints re-match a face after re-import. */
const matched = { ...placed, ...identity, fingerprint: Schema.String }

export const PlaneFaceSchema = Schema.Struct({ ...shapes.plane, ...matched })
export const CylinderFaceSchema = Schema.Struct({ ...shapes.cylinder, ...matched })
export const ConeFaceSchema = Schema.Struct({ ...shapes.cone, ...matched })
export const SphereFaceSchema = Schema.Struct({ ...shapes.sphere, ...matched })
export const TorusFaceSchema = Schema.Struct({ ...shapes.torus, ...matched })
export const FreeformFaceSchema = Schema.Struct({ ...shapes.freeform, ...matched })

/** One face of the geometry index, tagged on `kind`: narrowing on it gives that kind's fields. */
export const FaceInfoSchema = Schema.Union([
  PlaneFaceSchema,
  CylinderFaceSchema,
  ConeFaceSchema,
  SphereFaceSchema,
  TorusFaceSchema,
  FreeformFaceSchema,
]).annotate({ identifier: "FaceInfo" })
export type FaceInfo = typeof FaceInfoSchema.Type
export type PlaneFace = typeof PlaneFaceSchema.Type
export type CylinderFace = typeof CylinderFaceSchema.Type

/**
 * The fingerprint of a face: kind, area and centroid to 0.1, then the normal (planes), axis
 * direction (cylinders, cones) and radius (cylinders, spheres) to 0.01, joined by "|". Equal
 * for the same face across imports; the only place a fingerprint is made.
 */
export const fingerprintOf = (s: FaceSignature): string => {
  const extra = ((): readonly number[] => {
    switch (s.kind) {
      case "plane":
        return s.normal
      case "cylinder":
        return [...s.axis.direction, s.radius]
      case "cone":
        return s.axis.direction
      case "sphere":
        return [s.radius]
      case "torus":
      case "bspline":
      case "other":
        return []
    }
  })()
  return [
    s.kind,
    formatKey(s.area, 1),
    s.centroid.map((c) => formatKey(c, 1)).join(","),
    ...extra.map((x) => formatKey(x, 2)),
  ].join("|")
}

/** A helper's face with its fingerprint: the one way a FaceInfo gets one. */
export const withFingerprint = (face: FaceDraft): FaceInfo => ({
  ...face,
  fingerprint: fingerprintOf(face),
})

export const EdgeInfoSchema = Schema.Struct({
  id: EdgeIdSchema,
  faces: Schema.Array(FaceIdSchema),
  length: Schema.Finite,
  dihedralDeg: Schema.Finite,
  sharpConcave: Schema.Boolean,
}).annotate({ identifier: "EdgeInfo" })
export type EdgeInfo = typeof EdgeInfoSchema.Type

/**
 * Which model axis the view treats as up. Only the view turns: geometry, commands, results and
 * reports keep the file's own axes, so "+Y" means the model's +Y whichever way is up. SolidWorks
 * and the files it writes have Y up; Loadpath's default, like most CAE, is Z up.
 */
export const UP_AXES = ["+Z", "+Y"] as const
export const UpAxisSchema = Schema.Literals(UP_AXES).annotate({
  description:
    'Which model axis the view treats as up: "+Z" (the default) or "+Y" (parts saved lying on their back). Only the view turns; directions such as "-Z" keep meaning the model\'s own axes.',
})
export type UpAxis = typeof UpAxisSchema.Type

export const GeometrySourceSchema = Schema.Struct({
  kind: Schema.Literals(["step", "solidcraft"]),
  path: Schema.String,
  sha256: Schema.String,
  units: Schema.Literal("mm"),
  /** The program that wrote the file, as its header names it (STEP FILE_NAME), when it does. */
  producer: Schema.optionalKey(Schema.String),
  /** The length unit the file declares; absent where the mesher did not read one (not STEP). */
  declaredUnit: Schema.optionalKey(DeclaredUnitSchema),
  /** The unit the file's lengths were read in instead of the declared one (geometry.import units). */
  readAs: Schema.optionalKey(LengthUnitSchema),
})
export type GeometrySource = typeof GeometrySourceSchema.Type

/** What selectors call a body: "body1" is the largest by volume, then "body2", and so on. */
export const BodyHandleSchema = Schema.String.check(Schema.isPattern(/^body[1-9][0-9]*$/)).pipe(
  Schema.brand("BodyHandle"),
)
export type BodyHandle = typeof BodyHandleSchema.Type

export const BodySchema = Schema.Struct({
  /** The Gmsh volume tag ("b3"): stable for one file, never shown to a person. */
  id: BodyIdSchema,
  handle: BodyHandleSchema,
  /** The STEP product name when the file gives one ("Bracket"). */
  name: Schema.NullOr(Schema.String),
  volume: Schema.Finite,
  bbox: BoxSchema,
  centroid: Vec3Schema,
  faces: Schema.Array(FaceIdSchema),
})
export type Body = typeof BodySchema.Type

/** What an interface is called ("i1"): stable for one file, ordered by body pair. */
export const InterfaceIdSchema = Schema.String.check(Schema.isPattern(/^i[1-9][0-9]*$/)).pipe(
  Schema.brand("InterfaceId"),
)
export type InterfaceId = typeof InterfaceIdSchema.Type

export const INTERFACE_SHAPES = [
  "coincident",
  "parallelGap",
  "coaxial",
  "point",
  "line",
  "overlap",
] as const
export type InterfaceShape = (typeof INTERFACE_SHAPES)[number]

const interfaceFields = {
  id: InterfaceIdSchema,
  bodies: Schema.Tuple([BodyIdSchema, BodyIdSchema]),
  /** Each body's faces on the interface, in the order of `bodies`. */
  faces: Schema.Tuple([Schema.Array(FaceIdSchema), Schema.Array(FaceIdSchema)]),
  /** mm² of the facing region (0 for point and line). */
  area: Schema.Finite,
}

/**
 * Where two bodies of the file meet or nearly meet, found on import from the B-rep and classified
 * by its shape. Each shape carries only what it means: a gap its distance, an overlap its volume,
 * a coaxial pair its axis and radial clearance.
 */
export const InterfaceSchema = Schema.Union([
  /** Faces shared after fragmenting, so the bodies mesh with shared nodes. `axis` when the faces
   * are one cylinder (a pin filling its hole). */
  Schema.Struct({
    ...interfaceFields,
    shape: Schema.Literal("coincident"),
    axis: Schema.optionalKey(AxisSchema),
  }),
  /** Two flat faces facing each other across a gap, mm (0 when they touch but are meshed apart,
   * beside an overlap). */
  Schema.Struct({
    ...interfaceFields,
    shape: Schema.Literal("parallelGap"),
    distance: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  /** A shaft in a bore with clearance all round: `radialGap` is bore radius − shaft radius, mm. */
  Schema.Struct({
    ...interfaceFields,
    shape: Schema.Literal("coaxial"),
    axis: AxisSchema,
    radialGap: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
  /** Faces that touch, or nearly touch, only at a point or along a line, `distance` mm apart. */
  Schema.Struct({
    ...interfaceFields,
    shape: Schema.Literals(["point", "line"]),
    distance: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  /** Bodies that share `volume` mm³; they are never fused. A shaft larger than its bore has the
   * shared `axis` and the interference `depth`, shaft radius − bore radius, mm. */
  Schema.Struct({
    ...interfaceFields,
    shape: Schema.Literal("overlap"),
    volume: Schema.Finite.check(Schema.isGreaterThan(0)),
    axis: Schema.optionalKey(AxisSchema),
    depth: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
  }),
]).annotate({ identifier: "Interface" })
export type Interface = typeof InterfaceSchema.Type

/** How far apart an interface's bodies are, mm: 0 touching, negative when they overlap. */
export const interfaceDistance = (i: Interface): number => {
  switch (i.shape) {
    case "coincident":
      return 0
    case "coaxial":
      return i.radialGap
    case "overlap":
      return -(i.depth ?? Math.cbrt(i.volume))
    case "parallelGap":
    case "point":
    case "line":
      return i.distance
  }
}

/**
 * The only description of geometry the rest of the system sees. Produced by the mesher adapter;
 * derived features (holes, bosses, named planar faces) are computed from it by `@loadpath/study`.
 */
export const GeometryIndexSchema = Schema.Struct({
  source: GeometrySourceSchema,
  bodies: Schema.Array(BodySchema),
  faces: Schema.Array(FaceInfoSchema),
  edges: Schema.Array(EdgeInfoSchema),
  /** Where the bodies meet or nearly meet (none for one body). */
  interfaces: Schema.Array(InterfaceSchema),
  /** Body pairs import ran out of time to check; absent when every pair was checked. */
  unchecked: Schema.optionalKey(Schema.Array(Schema.Tuple([BodyIdSchema, BodyIdSchema]))),
  /** What import found wrong with the file and what it repaired; absent when it was not checked. */
  report: Schema.optionalKey(ImportReportSchema),
}).annotate({ identifier: "GeometryIndex" })
export type GeometryIndex = typeof GeometryIndexSchema.Type

// ---------------------------------------------------------------------------------------------
// Derived features (computed by @loadpath/study, carried in snapshots and query results)

const NonEmptyFaceIds = Schema.NonEmptyArray(FaceIdSchema)

export const CylindricalFeatureSchema = Schema.Struct({
  kind: Schema.Literals(["hole", "boss"]),
  name: Schema.String,
  faces: NonEmptyFaceIds,
  radius: Schema.Finite,
  diameter: Schema.Finite,
  axis: AxisSchema,
  length: Schema.Finite,
  area: Schema.Finite,
  centroid: Vec3Schema,
})
export type CylindricalFeature = typeof CylindricalFeatureSchema.Type

export const PlanarFeatureSchema = Schema.Struct({
  kind: Schema.Literal("planar"),
  name: Schema.String,
  faces: NonEmptyFaceIds,
  normal: Vec3Schema,
  area: Schema.Finite,
  centroid: Vec3Schema,
})
export type PlanarFeature = typeof PlanarFeatureSchema.Type

export const FeatureSchema = Schema.Union([CylindricalFeatureSchema, PlanarFeatureSchema]).annotate(
  {
    identifier: "Feature",
  },
)
export type Feature = typeof FeatureSchema.Type
