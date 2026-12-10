import type { MeasuredPart } from "./estimate.ts"
import type {
  Body,
  BodyId,
  DeclaredUnit,
  EdgeInfo,
  FaceId,
  FaceInfo,
  ImportReport,
  LengthUnit,
  Interface,
  Vec3,
} from "@loadpath/contracts"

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
  /** The length unit the file declares (null when it names none). */
  readonly declaredUnit: DeclaredUnit
  /** Where the bodies meet or nearly meet; overlapping bodies are left unfused. */
  readonly interfaces: readonly Interface[]
  /** Body pairs import ran out of time to check; absent when it checked them all. */
  readonly unchecked?: readonly (readonly [BodyId, BodyId])[]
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
  /** A face two bodies share lists one side here; `interfaceSides` has both. */
  readonly faceElementFaces: Readonly<Record<FaceId, readonly ElementFace[]>>
  /** The outer skin: faces two bodies share are inside the part and not in it. */
  readonly surfaceTriangles: Uint32Array
  readonly bodies: MeshBodies
}

/** Which body each element belongs to, and the faces where two bodies meet. */
export interface MeshBodies {
  /** The bodies, in the order `elementBody` counts them. */
  readonly ids: readonly [BodyId, ...BodyId[]]
  /** Per element, its body's index into `ids`. */
  readonly elementBody: Uint16Array
  /** Each face two bodies share, with its element faces on each side, by body. */
  readonly interfaceSides: Readonly<
    Record<FaceId, Readonly<Record<BodyId, readonly ElementFace[]>>>
  >
}

/** A mesh of one body: every element is that body's and no face is shared. */
export const oneBody = (id: BodyId, elementCount: number): MeshBodies => ({
  ids: [id],
  elementBody: new Uint16Array(elementCount),
  interfaceSides: {},
})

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

/**
 * Part of one flat face to cut into faces of its own before meshing (a patch target): a disc of
 * `radius`, or a rectangle `width` along `u` by `height` along `v`, about `center` (mm).
 */
export interface PatchImprint {
  /** Names the patch's region in the mesh result. */
  readonly key: string
  readonly face: FaceId
  readonly center: Vec3
  readonly u: Vec3
  readonly v: Vec3
  readonly normal: Vec3
  readonly shape:
    | { readonly kind: "disc"; readonly radius: number }
    | { readonly kind: "rectangle"; readonly width: number; readonly height: number }
    /** Round a hole the face already has (a bolt head's bearing ring): radii in mm. */
    | { readonly kind: "annulus"; readonly inner: number; readonly outer: number }
}

/** A patch's faces in the mesh: its nodes and its (element, local face) pairs. */
export interface PatchRegion {
  readonly nodes: readonly number[]
  readonly elementFaces: readonly ElementFace[]
}

export interface MeshRequest {
  readonly stepPath: string
  /** Read the file's lengths in this unit, as its import did (geometry.import `units`). */
  readonly units?: LengthUnit | undefined
  readonly workDir: string
  /** mm, positive */
  readonly globalSize: number
  readonly refinements: readonly Refinement[]
  /** Patches to imprint; none when left out. */
  readonly patches?: readonly PatchImprint[]
  readonly order: 2
  /**
   * The part's volume and face areas (its geometry index). With them the mesh is estimated first:
   * refused before Gmsh starts when it cannot fit in memory, and capped at three times the
   * estimate. Without them only the machine's cap for a tool applies.
   */
  readonly part?: MeasuredPart
  /**
   * Multiplies the final size field (global size, every refinement, curvature sizing) at every
   * point: a mesh-independence study's coarser (> 1) or finer (< 1) mesh. Default 1.
   */
  readonly sizeFactor?: number
  /** Apply `sizeFactor` only inside this ball (mm), blending back to 1 over one radius outside. */
  readonly sizeBall?: {
    readonly center: readonly [number, number, number]
    readonly radius: number
  }
  /**
   * The curvature floor to use (a fraction of the local size, as the response reports it) instead
   * of choosing one: every mesh of a study keeps the verdict mesh's.
   */
  readonly curvatureFloor?: number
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
  | "MeshTooLarge"
  | "OutOfMemory"
  | "ProtocolError"

export interface MesherError {
  readonly _tag: "MesherError"
  readonly code: MesherErrorCode
  readonly message: string
  readonly fix: string
  /** Helper log tail, for humans debugging a failure. */
  readonly details?: string
  /** The faces the failure happened on, when the mesher could tell (a surface it could not mesh). */
  readonly faces?: readonly FaceId[]
}
