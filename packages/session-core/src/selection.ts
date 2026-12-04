import type { SelectionView, UserSelection } from "@loadpath/contracts"
import { type Study, findItem, itemLabel, loadedGeometry } from "@loadpath/study"

/*
 * The user's selection in the app, as the app last reported it over its connection. It is UI
 * state, not part of the study: never in history, gone when that connection closes. Agents read
 * it (every bridged MCP reply carries it) so "this hole" can be resolved.
 */

/** The selection in target words: whole features by name, other faces by id, the item by label. */
export const selectionView = (study: Study, selection: UserSelection): SelectionView => {
  const geometry = loadedGeometry(study)
  const faces = geometry === null ? [] : selection.faces.filter((f) => geometry.faces.has(f))
  const picked = new Set(faces)
  // Largest first, and a feature only when it adds faces: "faces.-X" and "face.-X" can be one face.
  const covered = new Set<string>()
  const features = (geometry?.features ?? [])
    .filter((f) => f.faces.every((id) => picked.has(id)))
    .toSorted((a, b) => b.faces.length - a.faces.length)
    .filter((f) => {
      const adds = f.faces.some((id) => !covered.has(id))
      for (const id of f.faces) covered.add(id)
      return adds
    })
  const item = selection.item === null ? undefined : findItem(study, selection.item)
  return {
    features: features.map((f) => f.name),
    faces: faces.filter((f) => !covered.has(f)),
    item: item === undefined ? null : { id: item.id, label: itemLabel(item) },
  }
}

export interface Selection {
  /** `client` reported the user's selection. */
  readonly set: (client: number, selection: UserSelection) => void
  /** `client` closed: its selection goes with it. */
  readonly drop: (client: number) => void
  readonly current: () => UserSelection | null
}

export const createSelection = (): Selection => {
  let latest: { readonly client: number; readonly selection: UserSelection } | null = null
  return {
    set: (client, selection) => {
      latest = { client, selection }
    },
    drop: (client) => {
      if (latest?.client === client) latest = null
    },
    current: () => latest?.selection ?? null,
  }
}
