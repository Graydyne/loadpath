import type { Brand } from "effect"

export type FaceId = Brand.Branded<string, "FaceId">
export type EdgeId = Brand.Branded<string, "EdgeId">
export type BodyId = Brand.Branded<string, "BodyId">

export type Vec3 = readonly [number, number, number]
export interface Box {
  readonly min: Vec3
  readonly max: Vec3
}

export type FaceKind = "plane" | "cylinder" | "cone" | "sphere" | "torus" | "bspline" | "other"

export interface FaceInfo {
  readonly id: FaceId
  readonly kind: FaceKind
  /** mm² */
  readonly area: number
  readonly centroid: Vec3
  /** Planes: outward unit normal. */
  readonly normal?: Vec3
  /** Cylinders and cones. Direction is a unit vector with its largest component positive. */
  readonly axis?: { readonly origin: Vec3; readonly direction: Vec3 }
  /** Cylinders and spheres. */
  readonly radius?: number
  /** Cylinders, cones, spheres: true when the material is outside the surface (a hole). */
  readonly concave?: boolean
  readonly bbox: Box
  readonly adjacent: readonly FaceId[]
  readonly fingerprint: string
}

export interface EdgeInfo {
  readonly id: EdgeId
  readonly faces: readonly FaceId[]
  readonly length: number
  /** Angle through the material: 90 at a box edge, 180 where faces meet tangentially, 270 in an inside corner. */
  readonly dihedralDeg: number
  /** Re-entrant edge (dihedral at least 190°): a stress singularity under load. */
  readonly sharpConcave: boolean
}

export interface BodyInfo {
  readonly id: BodyId
  readonly volume: number
  readonly bbox: Box
  readonly faces: readonly FaceId[]
}

/** The contract's GeometryIndex without `source` and `features` (added by the server and study). */
export interface GeometryIndexRaw {
  readonly bodies: readonly BodyInfo[]
  readonly faces: readonly FaceInfo[]
  readonly edges: readonly EdgeInfo[]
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
}

export interface Refinement {
  readonly faces: readonly FaceId[]
  /** mm, positive */
  readonly size: number
}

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
