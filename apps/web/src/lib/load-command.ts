import type { AvailableLoadKind, CommandJson } from "@loadpath/contracts"
import { LOAD_UI, type LoadEditor } from "./item-kinds"
import type { LoadDraft } from "./load-draft"
import type { LoadView } from "./study-view"

export type { DirectionJson, FixedDirectionJson, LoadDraft } from "./load-draft"

/** A draft's own kind's editor (each takes its own kind's draft, and `d.kind` picks it). */
const editorOf = (d: LoadDraft): LoadEditor<AvailableLoadKind> =>
  LOAD_UI[d.kind] as unknown as LoadEditor<AvailableLoadKind>

/**
 * The command that saves the load editor: add a new load, or update the one being edited. The
 * update's patch is the add's fields, so every field an add carries reaches an edit too.
 */
export function loadCommand(item: LoadView | undefined, d: LoadDraft): CommandJson {
  const add = editorOf(d).command(d)
  const named = d.name ? { name: d.name } : {}
  if (item) {
    const { cmd: _cmd, kind: _kind, ...fields } = add
    return { cmd: "item.update", id: item.id, patch: { ...fields, ...named } }
  }
  return { ...add, ...named }
}
