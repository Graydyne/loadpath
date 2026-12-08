import type { BlobStore, MeshPreview } from "@loadpath/session-core"
import { type Study, studyTitle } from "@loadpath/study"
import { plotModel } from "@loadpath/viewport"
import { Result } from "effect"
import { type MeshedPart, meshPicture } from "./pipeline/mesh-preview.ts"
import type { MeshPlan } from "./pipeline/request.ts"
import { render, renderAnswer } from "./results/render.ts"

/*
 * A mesh made on its own, for the session: its skin and quality published as blobs (the app draws
 * them before any results) and results.render "meshQuality" / "mesh" pictures of it.
 */

export const meshPreviewOf = (
  blobs: BlobStore,
  study: Study,
  meshed: MeshedPart,
  plan: MeshPlan,
): MeshPreview => {
  const picture = meshPicture(study, meshed, plan)
  const { skin } = picture
  const surface = { positions: skin.positions, indices: skin.indices, faceIds: skin.faceIds }
  return {
    summary: picture.summary,
    publish: () => {
      const ids = blobs.publish("mesh", {
        positions: { array: skin.positions, itemSize: 3 },
        indices: { array: skin.indices, itemSize: 3 },
        faceIds: { array: skin.faceIds, itemSize: 1 },
        quality: { array: picture.quality, itemSize: 1 },
      })
      return {
        summary: picture.summary,
        skin: {
          positions: ids.positions,
          indices: ids.indices,
          faceIds: ids.faceIds,
          vertices: skin.nodes.length,
          triangles: skin.indices.length / 3,
        },
        quality: { blob: ids.quality, itemSize: 1, range: picture.range, unit: "" },
      }
    },
    render: (command) => {
      const base = {
        view: command.view ?? "iso",
        width: command.width ?? 800,
        height: command.height ?? 600,
        title: studyTitle(study),
        background: command.theme ?? "dark",
        surface,
      }
      const options =
        command.field === "meshQuality"
          ? {
              ...base,
              plot: plotModel({
                field: "meshQuality",
                values: picture.quality,
                positions: skin.positions,
                yieldStrength: null,
                targetSafetyFactor: null,
                extremes: [{ label: "Min", at: picture.worst.at, value: picture.worst.value }],
                deformation: null,
                trusted: null,
              }),
            }
          : { ...base, plot: null }
      return Result.map(render(options, command.field), renderAnswer)
    },
  }
}
