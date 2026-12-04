import {
  BodySchema,
  EdgeInfoSchema,
  FaceDraftSchema,
  FaceIdSchema,
  ImportReportSchema,
  Vec3Schema as Vec3,
} from "@loadpath/contracts"
import { Schema } from "effect"

/** Schemas for the Python helper responses (the only untyped input this package reads). */

export const ImportResponse = Schema.Struct({
  index: Schema.Struct({
    bodies: Schema.Array(BodySchema),
    faces: Schema.Array(FaceDraftSchema),
    edges: Schema.Array(EdgeInfoSchema),
    report: ImportReportSchema,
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

export const SurfaceFixSchema = Schema.Struct({
  face: FaceIdSchema,
  error: Schema.String,
  algorithm: Schema.Literals(["Frontal-Delaunay", "Delaunay", "MeshAdapt"]),
  curvatureFloor: Schema.Finite,
})

export const MeshResponse = Schema.Struct({
  path: Schema.String,
  surfaceFixes: Schema.Array(SurfaceFixSchema),
  layout: Schema.Struct({
    nodes: ArraySpan,
    elements: ArraySpan,
    surfaceTriangles: ArraySpan,
    faceNodes: ArraySpan,
    faceElementFaces: ArraySpan,
  }),
  faces: Schema.Array(
    Schema.Struct({
      faceId: FaceIdSchema,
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
