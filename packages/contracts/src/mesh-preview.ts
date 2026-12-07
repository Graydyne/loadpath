import { Schema } from "effect"
import { FaceIdSchema } from "./ids"

/*
 * The mesh on its own, before a solve (mesh.generate): its size, its element quality and where
 * the poor elements are, and, when meshing fails, the faces it failed on.
 */

/**
 * Gmsh's scaled inverse condition number (SICN) below which an element is poor: the mesher's own
 * threshold (`POOR_SICN` in mesh_step.py) and the mesh check's.
 */
export const POOR_ELEMENT_QUALITY = 0.2

/** A mesh's element quality, from the minimum SICN of each element: 1 is ideal, ≤ 0 inverted. */
export const MeshQualitySummarySchema = Schema.Struct({
  /** The worst element's quality. */
  min: Schema.Finite,
  mean: Schema.Finite,
  /** How many elements are poor (quality below POOR_ELEMENT_QUALITY). */
  poor: Schema.Int,
  /** Of the poor elements, how many touch a face a fixture holds or a load acts on. */
  poorOnSetup: Schema.Int,
}).annotate({ identifier: "MeshQualitySummary" })
export type MeshQualitySummary = typeof MeshQualitySummarySchema.Type

/** A mesh made for the current setup: its counts, size and quality, said in one sentence too. */
export const MeshSummarySchema = Schema.Struct({
  elements: Schema.Int,
  nodes: Schema.Int,
  /** Global element size, mm. */
  size: Schema.Finite,
  quality: MeshQualitySummarySchema,
  /**
   * The verdict line: how many elements, of what size, and what share is poor, and whether any
   * poor ones touch a fixture or a load ("Of 24,310 elements of 1.95 mm, 12 (0.05%) are poor,
   * none on a fixture or load."). Plain words, no face ids.
   */
  sentence: Schema.String,
}).annotate({ identifier: "MeshSummary" })
export type MeshSummary = typeof MeshSummarySchema.Type

/**
 * mesh.generate's answer: "meshed" when this request made the mesh, "alreadyMeshed" when the
 * session already had the mesh of this very setup and answered it again without meshing.
 */
export const MeshGeneratedSchema = Schema.Struct({
  outcome: Schema.Literals(["meshed", "alreadyMeshed"]),
  mesh: MeshSummarySchema,
}).annotate({ identifier: "MeshGenerated" })
export type MeshGenerated = typeof MeshGeneratedSchema.Type

/**
 * A `MeshingFailed` error's `details` when the mesher could tell where it failed: the faces,
 * and each in words (the import report's words for a face it flagged, else its place). `likely`
 * is true when Gmsh did not say where and the faces come from the import report's defects.
 */
export const MeshFailureDetailsSchema = Schema.Struct({
  faces: Schema.NonEmptyArray(FaceIdSchema),
  places: Schema.NonEmptyArray(Schema.String),
  likely: Schema.Boolean,
  log: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MeshFailureDetails" })
export type MeshFailureDetails = typeof MeshFailureDetailsSchema.Type

/**
 * Where a meshing failure happened, from a `MeshingFailed` error's `details` as they arrive on
 * the wire: None when they do not name faces.
 */
export const decodeMeshFailure = Schema.decodeUnknownOption(MeshFailureDetailsSchema)
