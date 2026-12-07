import {
  type FaceId,
  type ItemId,
  type LoadpathError,
  type SelectionConfirm,
  commandText,
  formatSelector,
  loadpathError,
} from "@loadpath/contracts"
import type { ChangeFact } from "@loadpath/text"
import { Result } from "effect"
import { itemLabel } from "./describe"
import { loadDirection } from "./direction"
import { type LoadedGeometry, faceRefOf } from "./features"
import {
  type Item,
  type Member,
  type NamedSet,
  type NonEmpty,
  type Study,
  type Target,
  type TargetOf,
  findItem,
  mapNonEmpty,
  membersFaces,
} from "./model"
import { facesPlace } from "./places"
import { renamedTarget } from "./rematch"
import { resolveSelector } from "./resolve"
import { type ShapeError, bearingGeometry, supportGeometry } from "./support-geometry"

/*
 * selection.confirm: a person or agent settles a target a re-import left waiting or lost, by
 * accepting its best guess or naming where it belongs (a selector or face ids). Nothing else ever turns a "needs-confirmation" target "ok", so
 * study.run (which refuses while one waits) never solves a guess.
 */

type Unsettled = TargetOf<"needs-confirmation"> | TargetOf<"lost">

/** The faces as members: each hole or boss whose faces are all given as one, the rest one by one. */
const membersOn = (faces: NonEmpty<FaceId>, geometry: LoadedGeometry): NonEmpty<Member> => {
  const given = new Set<FaceId>(faces)
  const features = geometry.features.filter(
    (f) => f.kind !== "planar" && f.faces.every((id) => given.has(id)),
  )
  const grouped = new Set(features.flatMap((f) => f.faces))
  const ref = (id: FaceId) => {
    const face = geometry.faces.get(id)
    if (face === undefined) throw new Error(`confirmed face ${id} vanished`)
    return faceRefOf(face)
  }
  const members: Member[] = [
    ...features.map((f) => ({ label: f.name, faces: mapNonEmpty(f.faces, ref) })),
    ...faces
      .filter((id) => !grouped.has(id))
      .map((id) => ({ label: id, faces: [ref(id)] as const })),
  ]
  const [first, ...rest] = members
  if (first === undefined) throw new Error("confirmed faces made no member")
  return [first, ...rest]
}

const notWaiting = (what: string, fix: string): LoadpathError =>
  loadpathError(
    "InvalidCommand",
    `${what} is not waiting for confirmation: its faces were matched after the last import.`,
    fix,
  )

/** The settled target on `faces`, named as before when a name still fits them. */
const settle = (target: Unsettled, faces: NonEmpty<FaceId>, geometry: LoadedGeometry): Target => {
  const members = membersOn(faces, geometry)
  const { selector } = renamedTarget(target.selector, target.members, members, geometry)
  return { selector, members, status: "ok" }
}

const isFaceList = (where: SelectionConfirm["faces"]): where is NonEmpty<FaceId> =>
  Array.isArray(where)

/** Where the command puts the target: its best guess, a selector's faces, or the faces given. */
const chosenFaces = (
  where: SelectionConfirm["faces"],
  what: string,
  target: Unsettled,
  study: Study,
  geometry: LoadedGeometry,
): Result.Result<NonEmpty<FaceId>, LoadpathError> => {
  if (where === "best")
    return target.status === "needs-confirmation"
      ? Result.succeed(target.candidates[0].faces)
      : Result.fail(
          loadpathError(
            "InvalidCommand",
            `${what} is lost, so there is no guess to accept: it was on ${target.was}.`,
            `Say where it goes now with a selector, e.g. "faces": {"query": {"kind": "hole", "near": [x, y, z], "count": 1}}, or remove it.`,
          ),
        )
  const selector = isFaceList(where) ? { by: "faces" as const, faces: where } : where
  return Result.map(
    resolveSelector(selector, { geometry, selections: study.selections }),
    membersFaces,
  )
}

/** Supports and bearing loads must still fit the faces they are confirmed on. */
const fits = (
  item: Item,
  target: Target,
  geometry: LoadedGeometry,
): Result.Result<void, ShapeError> => {
  if (item.kind === "support")
    return Result.map(supportGeometry(item.command.kind, target, geometry), () => undefined)
  if (item.kind !== "load") return Result.succeed(undefined)
  const direction = loadDirection(item, geometry)
  if (direction === null) return Result.succeed(undefined)
  return Result.flatMap(direction, ({ direction: d }) =>
    item.command.kind === "bearing"
      ? Result.map(bearingGeometry(target, d, geometry), () => undefined)
      : Result.succeed(undefined),
  )
}

/** Settle the faces a load's direction is taken from (`{"item": id, "of": "direction"}`). */
const confirmReference = (
  study: Study,
  id: ItemId,
  where: SelectionConfirm["faces"],
  geometry: LoadedGeometry,
): Result.Result<{ study: Study; fact: ChangeFact }, LoadpathError> => {
  const item = findItem(study, id)
  const reference =
    item !== undefined && item.kind === "load" && "reference" in item ? item.reference : undefined
  if (item === undefined || item.kind !== "load" || reference === undefined)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `${id} has no direction taken from the part to confirm.`,
        'Only a load whose direction is {"normal": …} or {"along": …} has one.',
      ),
    )
  if (reference.status === "ok")
    return Result.fail(
      notWaiting(
        `The direction of ${id}`,
        'To take it from other faces, use item.update with a new "direction".',
      ),
    )
  const what = `The direction of ${id}`
  return Result.flatMap(chosenFaces(where, what, reference, study, geometry), (faces) => {
    const settled = settle(reference, faces, geometry)
    const moved = { ...item, reference: settled }
    const checked = loadDirection(moved, geometry)
    const fitsNow =
      checked === null ? Result.succeed(undefined) : Result.map(checked, () => undefined)
    return Result.map(fitsNow, () => ({
      study: { ...study, items: study.items.map((i) => (i.id === item.id ? moved : i)) },
      fact: {
        kind: "confirmed",
        what: `the direction of ${itemLabel(item)}`,
        place: facesPlace(geometry.places, faces),
      } as const,
    }))
  })
}

/** True when `selector` names the set `name`, alone or in a name list. */
const followsSet = (target: Target, name: string): boolean => {
  const s = target.selector
  return (
    (s.by === "name" && s.name === name) ||
    (s.by === "names" && s.names.some((n) => n.name === name))
  )
}

const confirmItem = (
  study: Study,
  id: ItemId,
  where: SelectionConfirm["faces"],
  geometry: LoadedGeometry,
): Result.Result<{ study: Study; fact: ChangeFact }, LoadpathError> => {
  const item = findItem(study, id)
  if (item === undefined)
    return Result.fail(
      loadpathError(
        "ItemNotFound",
        `There is no item "${id}".`,
        "Use an item id from the re-match report or the study tree.",
      ),
    )
  const target = item.target
  if (target === null)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `${item.id} has no faces to confirm.`,
        "Only supports, loads and mesh controls on faces wait for confirmation.",
      ),
    )
  if (target.status === "ok")
    return Result.fail(
      notWaiting(item.id, `To put it on other faces, use item.update with a new target.`),
    )
  const waitingSet = study.selections.find(
    (s) => s.target.status !== "ok" && followsSet(target, s.name),
  )
  if (waitingSet !== undefined)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `${item.id} targets the named set "${waitingSet.name}", which waits for confirmation itself.`,
        `Confirm the set; ${item.id} follows it: ${commandText({ cmd: "selection.confirm", target: { selection: waitingSet.name }, faces: "best" })}, or give the set's faces in "faces".`,
      ),
    )
  return Result.flatMap(chosenFaces(where, item.id, target, study, geometry), (faces) => {
    const settled = settle(target, faces, geometry)
    return Result.map(fits(item, settled, geometry), () => ({
      study: {
        ...study,
        items: study.items.map((i) => (i.id === item.id ? { ...item, target: settled } : i)),
      },
      fact: {
        kind: "confirmed",
        what: itemLabel(item),
        place: facesPlace(geometry.places, faces),
      } as const,
    }))
  })
}

const confirmSet = (
  study: Study,
  name: string,
  where: SelectionConfirm["faces"],
  geometry: LoadedGeometry,
): Result.Result<{ study: Study; fact: ChangeFact }, LoadpathError> => {
  const set = study.selections.find((s) => s.name === name)
  if (set === undefined)
    return Result.fail(
      loadpathError(
        "SelectionNotFound",
        `There is no named set "${name}".`,
        "Use a set name from the re-match report or geometry.query.",
      ),
    )
  if (set.target.status === "ok")
    return Result.fail(
      notWaiting(
        `Named set "${name}"`,
        `To change its faces, name it again with selection.name ${formatSelector(set.target.selector)}.`,
      ),
    )
  const unsettled = set.target
  return Result.map(
    chosenFaces(where, `Named set "${name}"`, unsettled, study, geometry),
    (faces) => confirmSetOn(study, set, unsettled, faces, geometry),
  )
}

const confirmSetOn = (
  study: Study,
  set: NamedSet,
  unsettled: Unsettled,
  faces: NonEmpty<FaceId>,
  geometry: LoadedGeometry,
): { study: Study; fact: ChangeFact } => {
  const name = set.name
  const confirmed: NamedSet = { ...set, target: settle(unsettled, faces, geometry) }
  const selections = study.selections.map((s) => (s.name === name ? confirmed : s))
  // What follows the set and waited with it is settled with it.
  const ctx = { geometry, selections }
  const items = study.items.map((item): Item => {
    const target = item.target
    if (target === null || target.status === "ok" || !followsSet(target, name)) return item
    const members = resolveSelector(target.selector, ctx)
    return Result.isSuccess(members)
      ? { ...item, target: { selector: target.selector, members: members.success, status: "ok" } }
      : item
  })
  return {
    study: { ...study, selections, items },
    fact: {
      kind: "confirmed",
      what: `named set "${name}"`,
      place: facesPlace(geometry.places, faces),
    },
  }
}

/** Apply selection.confirm. */
export const confirmTarget = (
  study: Study,
  command: SelectionConfirm,
): Result.Result<{ study: Study; fact: ChangeFact }, LoadpathError> => {
  if (study.geometry.status !== "loaded")
    return Result.fail(
      loadpathError(
        "NoGeometry",
        "Cannot confirm a target: no geometry is loaded.",
        `Import the part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
      ),
    )
  const geometry = study.geometry.geometry
  if (!("item" in command.target))
    return confirmSet(study, command.target.selection, command.faces, geometry)
  return command.target.of === "direction"
    ? confirmReference(study, command.target.item, command.faces, geometry)
    : confirmItem(study, command.target.item, command.faces, geometry)
}
