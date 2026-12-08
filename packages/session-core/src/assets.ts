import type { TessellationRef } from "@loadpath/contracts"
import type { Study } from "@loadpath/study"
import type { BlobStore } from "./blobs.ts"
import type { PackedTessellation, Part } from "./services.ts"

/*
 * Imported geometry by sha256, so undo, redo and re-imports find their STEP file and display
 * tessellation without importing again.
 */

export interface GeometryAsset extends Part {
  readonly ref: TessellationRef
}

export interface Assets {
  /** Publish an imported part's tessellation and remember where its STEP file is. */
  readonly store: (sha: string, stepPath: string, tessellation: PackedTessellation) => void
  /** The part's STEP file now lives at `stepPath` (copied into a project); the drawing stays. */
  readonly move: (sha: string, stepPath: string) => void
  /** The asset of the study's loaded geometry; undefined when none is loaded in this session. */
  readonly of: (study: Study) => GeometryAsset | undefined
}

export const createAssets = (blobs: BlobStore): Assets => {
  const geometries = new Map<string, GeometryAsset>()
  return {
    store: (sha, stepPath, tessellation) => {
      const ids = blobs.publish(`geometry-${sha.slice(0, 12)}`, {
        positions: { array: tessellation.positions, itemSize: 3 },
        normals: { array: tessellation.normals, itemSize: 3 },
        indices: { array: tessellation.indices, itemSize: 3 },
        faceIds: { array: tessellation.faceIds, itemSize: 1 },
      })
      geometries.set(sha, {
        stepPath,
        tessellation,
        ref: {
          ...ids,
          vertices: tessellation.positions.length / 3,
          triangles: tessellation.indices.length / 3,
        },
      })
    },
    move: (sha, stepPath) => {
      const asset = geometries.get(sha)
      if (asset !== undefined) geometries.set(sha, { ...asset, stepPath })
    },
    of: (study) =>
      study.geometry.status === "loaded" ? geometries.get(study.geometry.source.sha256) : undefined,
  }
}
