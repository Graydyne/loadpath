import { type Brand, Result, Schema } from "effect"
import { type LoadpathError, loadpathError } from "./errors"
import { formatVector } from "./format"
import { hasKey, parsedCodec } from "./schema-util"

export type Vec3 = readonly [number, number, number]

export const Vec3Schema = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]).annotate({
  identifier: "Vec3",
  description: "A point or vector [x, y, z]; coordinates in mm.",
  examples: [[0, 0, 50]],
})

/** A vector of length 1. Only {@link normalise}, {@link axisVector} and the Direction schema make one. */
export type UnitVec3 = Vec3 & Brand.Brand<"UnitVec3">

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
  return [v[0] / length, v[1] / length, v[2] / length] as unknown as UnitVec3
}

export const AXIS_LABELS = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const
export type AxisLabel = (typeof AXIS_LABELS)[number]

const AXIS_VECTORS: Readonly<Record<AxisLabel, Vec3>> = {
  "+X": [1, 0, 0],
  "-X": [-1, 0, 0],
  "+Y": [0, 1, 0],
  "-Y": [0, -1, 0],
  "+Z": [0, 0, 1],
  "-Z": [0, 0, -1],
}

export const axisVector = (label: AxisLabel): UnitVec3 => AXIS_VECTORS[label] as UnitVec3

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

export const DirectionSchema = parsedCodec(
  Schema.Union([Schema.Literals(AXIS_LABELS), Vec3Schema]).annotate({
    expected: 'an axis "+X", "-X", "+Y", "-Y", "+Z", "-Z" or a non-zero vector [x, y, z]',
    description:
      'Direction: an axis "+X", "-X", "+Y", "-Y", "+Z", "-Z", or a vector [x, y, z] (normalised; zero rejected).',
    examples: ["-Z", [0, -0.6, -0.8]],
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

export type FaceId = string & Brand.Brand<"FaceId">
export type EdgeId = string & Brand.Brand<"EdgeId">
export type BodyId = string & Brand.Brand<"BodyId">
/** A study item (support, load, refinement): "support-1", "load-2", "refine-1". */
export type ItemId = string & Brand.Brand<"ItemId">

export const FaceIdSchema = Schema.NonEmptyString.pipe(Schema.brand("FaceId")).annotate({
  description: 'A face id from the geometry index, e.g. "f12".',
})
export const EdgeIdSchema = Schema.NonEmptyString.pipe(Schema.brand("EdgeId"))
export const BodyIdSchema = Schema.NonEmptyString.pipe(Schema.brand("BodyId"))

export const ITEM_KINDS = ["support", "load", "refine"] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export const ItemIdSchema = Schema.String.check(
  Schema.isPattern(/^(support|load|refine)-[1-9][0-9]*$/, {
    message: 'Item ids look like "support-1", "load-2" or "refine-1"; see the study tree.',
  }),
)
  .pipe(Schema.brand("ItemId"))
  .annotate({
    description: 'An item id such as "load-2" (from the study tree or a previous result).',
  })

export const makeItemId = (kind: ItemKind, n: number): ItemId => `${kind}-${n}` as ItemId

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

export const FaceInfoSchema = Schema.Struct({
  id: FaceIdSchema,
  kind: Schema.Literals(FACE_KINDS),
  area: Schema.Finite,
  centroid: Vec3Schema,
  normal: Schema.optionalKey(Vec3Schema),
  axis: Schema.optionalKey(AxisSchema),
  radius: Schema.optionalKey(Schema.Finite),
  concave: Schema.optionalKey(Schema.Boolean),
  bbox: BoxSchema,
  adjacent: Schema.Array(FaceIdSchema),
  fingerprint: Schema.String,
}).annotate({ identifier: "FaceInfo" })
export type FaceInfo = typeof FaceInfoSchema.Type

export const EdgeInfoSchema = Schema.Struct({
  id: EdgeIdSchema,
  faces: Schema.Array(FaceIdSchema),
  length: Schema.Finite,
  dihedralDeg: Schema.Finite,
  sharpConcave: Schema.Boolean,
}).annotate({ identifier: "EdgeInfo" })
export type EdgeInfo = typeof EdgeInfoSchema.Type

export const GeometrySourceSchema = Schema.Struct({
  kind: Schema.Literals(["step", "solidcraft"]),
  path: Schema.String,
  sha256: Schema.String,
  units: Schema.Literal("mm"),
})
export type GeometrySource = typeof GeometrySourceSchema.Type

export const BodySchema = Schema.Struct({
  id: BodyIdSchema,
  volume: Schema.Finite,
  bbox: BoxSchema,
  faces: Schema.Array(FaceIdSchema),
})
export type Body = typeof BodySchema.Type

/**
 * The only description of geometry the rest of the system sees. Produced by the mesher adapter;
 * derived features (holes, bosses, named planar faces) are computed from it by `@loadpath/study`.
 */
export const GeometryIndexSchema = Schema.Struct({
  source: GeometrySourceSchema,
  bodies: Schema.Array(BodySchema),
  faces: Schema.Array(FaceInfoSchema),
  edges: Schema.Array(EdgeInfoSchema),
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
