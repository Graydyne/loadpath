import { type FaceId, type FaceInfo, type LoadpathError, loadpathError } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { Result } from "effect"

/* The mesh's nodes and element faces on a study item's faces, shared by every kind's request. */

const meshFaceMissing = (face: FaceId): LoadpathError =>
  loadpathError(
    "MeshFaceMissing",
    `The mesh has no elements on face ${face}, so a support or load on it cannot be applied.`,
    "Re-import the geometry (the file may have changed since it was loaded), then run again.",
  )

export const collect = <A>(
  faces: readonly FaceId[],
  lookup: Readonly<Record<FaceId, readonly A[]>>,
): Result.Result<A[], LoadpathError> => {
  const out: A[] = []
  for (const face of faces) {
    const entries = lookup[face]
    if (entries === undefined) return Result.fail(meshFaceMissing(face))
    for (const x of entries) out.push(x)
  }
  return Result.succeed(out)
}

const uniqueNodes = (nodes: readonly number[]): number[] => [...new Set(nodes)]

export const facesOf = (faces: readonly { readonly face: FaceInfo }[]): FaceId[] =>
  faces.map((f) => f.face.id)

/** The unique mesh nodes on `faces`. */
export const nodesOf = (
  faces: readonly FaceId[],
  mesh: VolumeMesh,
): Result.Result<number[], LoadpathError> =>
  Result.map(collect(faces, mesh.faceNodeSets), uniqueNodes)

export const allOf = <A>(
  parts: readonly Result.Result<A, LoadpathError>[],
): Result.Result<A[], LoadpathError> => {
  const out: A[] = []
  for (const part of parts) {
    if (Result.isFailure(part)) return Result.fail(part.failure)
    out.push(part.success)
  }
  return Result.succeed(out)
}
