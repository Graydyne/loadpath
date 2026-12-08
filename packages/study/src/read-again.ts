import { type LoadedGeometry, faceRefOf } from "./features"
import { type Item, type Member, type Study, type Target, loadedGeometry } from "./model"

/*
 * The same file read again in another length unit (geometry.import `units`, spec 51 G1): its
 * bytes and OpenCASCADE's face tags are the same, only its lengths scale. Positions, areas and
 * fingerprints all change with the scale, so re-matching by them would lose every target; each
 * member is moved to the face with its own id instead, and re-matching then finds it exactly.
 */

const refreshed = (geometry: LoadedGeometry, member: Member): Member => {
  const [first, ...rest] = member.faces.map((ref) => {
    const face = geometry.faces.get(ref.id)
    return face === undefined ? ref : faceRefOf(face)
  })
  return first === undefined ? member : { ...member, faces: [first, ...rest] }
}

const retargeted = (geometry: LoadedGeometry, target: Target): Target => {
  const [first, ...rest] = target.members.map((m) => refreshed(geometry, m))
  return first === undefined ? target : { ...target, members: [first, ...rest] }
}

const itemRetargeted = <I extends Item>(geometry: LoadedGeometry, item: I): I => ({
  ...item,
  ...(item.target === null ? {} : { target: retargeted(geometry, item.target) }),
  ...("reference" in item && item.reference !== undefined
    ? { reference: retargeted(geometry, item.reference) }
    : {}),
})

/** `study` with its targets on `geometry`'s faces when `geometry` is its own file read again. */
export const readAgain = (study: Study, geometry: LoadedGeometry): Study => {
  const previous = loadedGeometry(study)?.index.source
  const next = geometry.index.source
  if (previous === undefined || previous.sha256 !== next.sha256) return study
  if (previous.readAs === next.readAs) return study
  return {
    ...study,
    selections: study.selections.map((s) => ({ ...s, target: retargeted(geometry, s.target) })),
    items: study.items.map((i) => itemRetargeted(geometry, i)),
  }
}
