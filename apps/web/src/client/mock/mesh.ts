import type { FaceId, LoadpathError, MeshPreset } from "@loadpath/contracts"
import type { BlobStore, MeshPreview } from "@loadpath/session-core"
import { type Study, meshSummary } from "@loadpath/study"
import { Result } from "effect"
import { type BracketParams, buildBracket } from "./bracket"
import { faceTag } from "./solve"

/*
 * The demo's mesh on its own (mesh.generate): the bracket tessellated at the study's element size,
 * with a smooth made-up element quality, worst at the fillet where real meshes are worst too.
 */

const PRESET_SIZE: Readonly<Record<MeshPreset, number>> = { coarse: 4, auto: 2, fine: 1 }

/** The demo's element size for a preset; a size in mm is used as given. */
const sizeOf = (study: Study): number =>
  study.mesh.size.preset === null ? study.mesh.size.size.value : PRESET_SIZE[study.mesh.size.preset]

export const demoMesh = (
  blobs: BlobStore,
  study: Study,
  params: BracketParams,
  /** The error the demo answers a render with: it has no headless renderer. */
  noRender: LoadpathError,
): MeshPreview => {
  const size = sizeOf(study)
  const t = buildBracket(params, size).tessellation
  const vertices = t.positions.length / 3
  const faceIds = new Uint32Array(t.triangleFace.length)
  t.triangleFace.forEach((fi, k) => {
    faceIds[k] = faceTag(t.faceIds[fi] ?? ("f0" as FaceId))
  })
  // Lowest along the inside corner (x and z both small), near 1 away from it.
  const quality = new Float32Array(vertices)
  for (let v = 0; v < vertices; v++) {
    const d = Math.hypot(t.positions[3 * v] ?? 0, t.positions[3 * v + 2] ?? 0)
    quality[v] = 0.95 - 0.6 * Math.exp(-d / (4 * params.r + 1))
  }
  let min = 1
  let sum = 0
  for (const q of quality) {
    min = Math.min(min, q)
    sum += q
  }
  const summary = meshSummary({
    elements: (t.indices.length / 3) * 3,
    nodes: vertices * 2,
    size,
    quality: { min, mean: sum / Math.max(1, vertices), poor: 0 },
    poorUnder: [],
  })
  return {
    summary,
    publish: () => {
      const ids = blobs.publish("mesh", {
        positions: { array: t.positions, itemSize: 3 },
        indices: { array: t.indices, itemSize: 3 },
        faceIds: { array: faceIds, itemSize: 1 },
        quality: { array: quality, itemSize: 1 },
      })
      return {
        summary,
        skin: {
          positions: ids.positions,
          indices: ids.indices,
          faceIds: ids.faceIds,
          vertices,
          triangles: t.indices.length / 3,
        },
        quality: { blob: ids.quality, itemSize: 1, range: [min, 1], unit: "" },
      }
    },
    render: () => Result.fail(noRender),
  }
}
