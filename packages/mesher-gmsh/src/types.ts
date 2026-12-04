import type { Body, EdgeInfo, FaceId, FaceInfo, ImportReport, Vec3 } from "@loadpath/contracts"

export type {
  Body as BodyInfo,
  BodyId,
  Box,
  EdgeId,
  EdgeInfo,
  FaceId,
  FaceInfo,
  FaceKind,
  Vec3,
} from "@loadpath/contracts"

/** The contract's GeometryIndex without `source` (added by the server). */
export interface GeometryIndexRaw {
  readonly bodies: readonly Body[]
  readonly faces: readonly FaceInfo[]
  readonly edges: readonly EdgeInfo[]
  readonly report: ImportReport
}

export interface FaceTessellation {
  readonly faceId: FaceId
  /** xyz per vertex, mm */
  readonly positions: Float32Array
  /** Outward unit normal per vertex. */
  readonly normals: Float32Array
  /** Triangles, counter-clockwise seen from outside. */
  readonly indices: Uint32Array
}

export type Tessellation = readonly FaceTessellation[]

/** [element index, CalculiX local face 1..4] */
export type ElementFace = readonly [number, number]

/**
 * Second-order tetrahedral mesh. All indices are 0-based.
 *
 * - `elements`: 10 node indices per element in CalculiX C3D10 order: corners 1-4, then the midside
 *   nodes of edges 1-2, 2-3, 3-1, 1-4, 2-4, 3-4.
 * - `faceElementFaces`: local faces in CalculiX order F1 = 1-2-3, F2 = 1-4-2, F3 = 2-4-3, F4 = 3-4-1.
 * - `surfaceTriangles`: 6 node indices per skin triangle (a b c, then midsides ab bc ca),
 *   counter-clockwise seen from outside.
 */
export interface VolumeMesh {
  readonly nodes: Float64Array
  readonly elements: Uint32Array
  readonly faceNodeSets: Readonly<Record<FaceId, readonly number[]>>
  readonly faceElementFaces: Readonly<Record<FaceId, readonly ElementFace[]>>
  readonly surfaceTriangles: Uint32Array
}

export interface MeshQuality {
  readonly elements: number
  readonly nodes: number
  /** Gmsh scaled inverse condition number per element: 1 is ideal, ≤ 0 is inverted. */
  readonly minSICN: number
  readonly meanSICN: number
  readonly fractionBelow02: number
  readonly worst: readonly { readonly sicn: number; readonly centroid: Vec3 }[]
  /** Surfaces the 2D mesher failed on and re-meshed alone; empty when every surface meshed at once. */
  readonly surfaceFixes: readonly SurfaceFix[]
}

/** A surface Gmsh's 2D mesher failed on, re-meshed alone: what failed and what meshed it. */
export interface SurfaceFix {
  readonly face: FaceId
  /** Gmsh's error, first line. */
  readonly error: string
  readonly algorithm: "Frontal-Delaunay" | "Delaunay" | "MeshAdapt"
  /** Curvature sizing on this surface stopped at this fraction of the size asked for. */
  readonly curvatureFloor: number
}

/** Elements of at most `size` mm on and near these faces. */
export interface FaceRefinement {
  readonly by: "faces"
  readonly faces: readonly FaceId[]
  /** mm, positive */
  readonly size: number
}

/** Elements of at most `size` mm inside a ball (mm), growing smoothly back outside it. */
export interface BallRefinement {
  readonly by: "around"
  readonly around: { readonly center: Vec3; readonly radius: number }
  /** mm, positive */
  readonly size: number
}

export type Refinement = FaceRefinement | BallRefinement

export interface MeshRequest {
  readonly stepPath: string
  readonly workDir: string
  /** mm, positive */
  readonly globalSize: number
  readonly refinements: readonly Refinement[]
  readonly order: 2
}

export type MesherErrorCode =
  | "ToolMissing"
  | "FileNotFound"
  | "GeometryImportFailed"
  | "NoSolid"
  | "TessellationFailed"
  | "MeshingFailed"
  | "HealFailed"
  | "UnknownFace"
  | "BadRequest"
  | "HelperCrashed"
  | "ImportTimeout"
  | "MeshTimeout"
  | "ProtocolError"

export interface MesherError {
  readonly _tag: "MesherError"
  readonly code: MesherErrorCode
  readonly message: string
  readonly fix: string
  /** Helper log tail, for humans debugging a failure. */
  readonly details?: string
}
