import { type Study, itemsOf, targetFaces } from "./model"

/*
 * What a study's mesh depends on, as one string: the part, the mesh size, the active mesh controls
 * and any part of a face a fixture or load imprints (a patch). Two studies with the same key mesh
 * the same, so a mesh made for one (mesh.generate) stands for the other; a different key means
 * the mesh shown is of an older setup.
 */
export const meshKey = (study: Study): string => {
  const geometry = study.geometry.status === "none" ? null : study.geometry.source.sha256
  const refinements = itemsOf(study, "refine")
    .filter((r) => !r.suppressed)
    .map((r) =>
      r.target === null
        ? { around: r.command.around, size: r.command.size.value }
        : { faces: targetFaces(r.target), size: r.command.size.value },
    )
  // A patch is cut into its face before meshing; any other target meshes as the part does.
  const imprinted = study.items.flatMap((i) =>
    i.kind !== "refine" && !i.suppressed && i.target !== null && i.target.selector.by === "patch"
      ? [i.target.selector]
      : [],
  )
  const size = study.mesh.size.preset ?? study.mesh.size.size.value
  return JSON.stringify({ geometry, size, refinements, imprinted })
}
