import {
  BodyIdSchema,
  BodySchema,
  DeclaredUnitSchema,
  EdgeInfoSchema,
  FaceDraftSchema,
  FaceIdSchema,
  ImportReportSchema,
  InterfaceSchema,
  Vec3Schema as Vec3,
  VersionSchema,
} from "@loadpath/contracts"
import { Schema } from "effect"

/** Schemas for the Python helper responses (the only untyped input this package reads). */

export const ImportResponse = Schema.Struct({
  index: Schema.Struct({
    bodies: Schema.Array(BodySchema),
    faces: Schema.Array(FaceDraftSchema),
    edges: Schema.Array(EdgeInfoSchema),
    report: ImportReportSchema,
    declaredUnit: DeclaredUnitSchema,
    interfaces: Schema.Array(InterfaceSchema),
    unchecked: Schema.optionalKey(Schema.Array(Schema.Tuple([BodyIdSchema, BodyIdSchema]))),
  }),
  tessellation: Schema.Struct({
    path: Schema.String,
    faces: Schema.Array(
      Schema.Struct({
        faceId: FaceIdSchema,
        positionsOffset: Schema.Int,
        positionsLength: Schema.Int,
        normalsOffset: Schema.Int,
        normalsLength: Schema.Int,
        indicesOffset: Schema.Int,
        indicesLength: Schema.Int,
      }),
    ),
  }),
})

const ArraySpan = Schema.Struct({ offset: Schema.Int, length: Schema.Int })

const SurfaceFixSchema = Schema.Struct({
  face: FaceIdSchema,
  error: Schema.String,
  algorithm: Schema.Literals(["Frontal-Delaunay", "Delaunay", "MeshAdapt"]),
  curvatureFloor: Schema.Finite,
})

/** The Gmsh and OpenCASCADE releases that meshed the part (toolchain stamp). */
export const MesherVersionsSchema = Schema.Struct({ gmsh: VersionSchema, occ: VersionSchema })
export type MesherVersions = typeof MesherVersionsSchema.Type

export const MeshResponse = Schema.Struct({
  path: Schema.String,
  surfaceFixes: Schema.Array(SurfaceFixSchema),
  /** The curvature floor the mesh was made with (a fraction of the local size). */
  curvatureFloor: Schema.Finite,
  versions: MesherVersionsSchema,
  layout: Schema.Struct({
    nodes: ArraySpan,
    elements: ArraySpan,
    surfaceTriangles: ArraySpan,
    faceNodes: ArraySpan,
    faceElementFaces: ArraySpan,
    elementQuality: ArraySpan,
    /** One body index per element; written only for more than one body. */
    elementBody: Schema.optionalKey(ArraySpan),
  }),
  /** The bodies, in the order `elementBody` counts them. */
  bodies: Schema.NonEmptyArray(BodyIdSchema),
  /** Each face two bodies share, with its element faces on each side, by body. */
  interfaceSides: Schema.Record(
    FaceIdSchema,
    Schema.Record(BodyIdSchema, Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
  ),
  faces: Schema.Array(
    Schema.Struct({
      faceId: FaceIdSchema,
      nodesStart: Schema.Int,
      nodesLength: Schema.Int,
      elementFacesStart: Schema.Int,
      elementFacesLength: Schema.Int,
    }),
  ),
  /** Each patch's region, in the same face node and element-face arrays as `faces`. */
  patches: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      nodesStart: Schema.Int,
      nodesLength: Schema.Int,
      elementFacesStart: Schema.Int,
      elementFacesLength: Schema.Int,
    }),
  ),
  quality: Schema.Struct({
    elements: Schema.Int,
    nodes: Schema.Int,
    minSICN: Schema.Finite,
    meanSICN: Schema.Finite,
    fractionBelow02: Schema.Finite,
    worst: Schema.Array(Schema.Struct({ sicn: Schema.Finite, centroid: Vec3 })),
  }),
})

const IssueCounts = Schema.Record(Schema.String, Schema.Int)

export const HealResponse = Schema.Struct({
  path: Schema.String,
  tolerance: Schema.Finite,
  before: IssueCounts,
  after: IssueCounts,
  volumeBefore: Schema.Finite,
  volumeAfter: Schema.Finite,
})
