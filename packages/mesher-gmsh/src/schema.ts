import { Schema } from "effect"

/** Schemas for the Python helper responses (the only untyped input this package reads). */

const Vec3 = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const Box = Schema.Struct({ min: Vec3, max: Vec3 })
export const FaceIdSchema = Schema.String.pipe(Schema.brand("FaceId"))
const EdgeIdSchema = Schema.String.pipe(Schema.brand("EdgeId"))
const BodyIdSchema = Schema.String.pipe(Schema.brand("BodyId"))

const FaceInfo = Schema.Struct({
  id: FaceIdSchema,
  kind: Schema.Literals(["plane", "cylinder", "cone", "sphere", "torus", "bspline", "other"]),
  area: Schema.Finite,
  centroid: Vec3,
  normal: Schema.optionalKey(Vec3),
  axis: Schema.optionalKey(Schema.Struct({ origin: Vec3, direction: Vec3 })),
  radius: Schema.optionalKey(Schema.Finite),
  concave: Schema.optionalKey(Schema.Boolean),
  bbox: Box,
  adjacent: Schema.Array(FaceIdSchema),
  fingerprint: Schema.String,
})

const EdgeInfo = Schema.Struct({
  id: EdgeIdSchema,
  faces: Schema.Array(FaceIdSchema),
  length: Schema.Finite,
  dihedralDeg: Schema.Finite,
  sharpConcave: Schema.Boolean,
})

const BodyInfo = Schema.Struct({
  id: BodyIdSchema,
  volume: Schema.Finite,
  bbox: Box,
  faces: Schema.Array(FaceIdSchema),
})

export const ImportResponse = Schema.Struct({
  index: Schema.Struct({
    bodies: Schema.Array(BodyInfo),
    faces: Schema.Array(FaceInfo),
    edges: Schema.Array(EdgeInfo),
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

export const MeshResponse = Schema.Struct({
  path: Schema.String,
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
