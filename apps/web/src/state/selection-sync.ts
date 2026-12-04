import { NO_SELECTION, type UserSelection } from "@loadpath/contracts"
import { editedItem, editorOf } from "./editor"
import { useSession } from "./session-store"
import { useUi } from "./ui-store"

/*
 * The user's selection, told to the server so agents can act on "this": the picked faces and the
 * study item whose editor is open.
 */

/** What the user has selected now. The item is looked up in the snapshot, so a stale id is none. */
export const currentSelection = (): UserSelection => {
  const edited = editedItem(editorOf(useUi.getState().mode))
  const items = useSession.getState().snapshot?.items ?? []
  const item = edited === null ? null : (items.find((i) => i.id === edited)?.id ?? null)
  return { faces: useUi.getState().selection, item }
}

const same = (a: UserSelection, b: UserSelection): boolean =>
  a.item === b.item &&
  a.faces.length === b.faces.length &&
  a.faces.every((f, i) => f === b.faces[i])

/**
 * Call `select` whenever the selection changes, at most once per frame (`frame` schedules the
 * call; it defaults to the next animation frame). Returns a function that stops.
 */
export function syncSelection(
  select: (selection: UserSelection) => void,
  frame: (run: () => void) => unknown = requestAnimationFrame,
): () => void {
  let sent = NO_SELECTION
  let scheduled = false
  const flush = () => {
    scheduled = false
    const now = currentSelection()
    if (same(now, sent)) return
    sent = now
    select(now)
  }
  const changed = () => {
    if (scheduled) return
    scheduled = true
    frame(flush)
  }
  const stops = [useUi.subscribe(changed), useSession.subscribe(changed)]
  changed()
  return () => {
    for (const stop of stops) stop()
  }
}
