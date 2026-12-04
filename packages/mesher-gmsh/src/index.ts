export { healGeometry, importGeometry, mesh } from "./api.ts"
export { surfaceFixSentence } from "./surface-fix.ts"
export {
  AUTO_ELEMENT_BUDGET,
  type AutoMesh,
  type AutoMeshPart,
  autoMesh,
  refinementCells,
  refinementEdgeCells,
} from "./auto-mesh.ts"
export type {
  BodyId,
  BallRefinement,
  BodyInfo,
  Box,
  EdgeId,
  EdgeInfo,
  ElementFace,
  FaceId,
  FaceInfo,
  FaceKind,
  FaceRefinement,
  FaceTessellation,
  GeometryIndexRaw,
  MeshQuality,
  MeshRequest,
  MesherError,
  MesherErrorCode,
  Refinement,
  SurfaceFix,
  Tessellation,
  Vec3,
  VolumeMesh,
} from "./types.ts"
