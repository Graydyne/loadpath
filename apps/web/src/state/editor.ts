import type { LoadKind, SupportKind } from "../protocol"

/**
 * What an item editor works on: a new item of a kind, or an existing item by id. Never both, never
 * neither, so an editor can't be "editing load-2 as a new pressure".
 */
export type Target<K extends string> =
  { readonly new: K; readonly edit?: never } | { readonly edit: string; readonly new?: never }

/** The open PropertiesPanel. */
export type Editor =
  | { readonly kind: "material" }
  | { readonly kind: "fixture"; readonly target: Target<SupportKind> }
  | { readonly kind: "load"; readonly target: Target<LoadKind> }
  | { readonly kind: "mesh" }
  | { readonly kind: "refine"; readonly target: Target<"refine"> }
  | { readonly kind: "study" }

/** What the pointer does on the part: preselect faces, fill the open editor, or probe results. */
export type Mode =
  | { readonly kind: "idle" }
  | { readonly kind: "editing"; readonly editor: Editor }
  | { readonly kind: "probing" }

export const IDLE_MODE: Mode = { kind: "idle" }

/** The open editor, or null. */
export const editorOf = (mode: Mode): Editor | null =>
  mode.kind === "editing" ? mode.editor : null

/** The id of the existing item an editor changes, or null for a new item or a study editor. */
export const editedItem = (editor: Editor | null): string | null =>
  editor !== null && "target" in editor ? (editor.target.edit ?? null) : null

/** Whether viewport clicks fill the editor's selection box (item editors have one). */
export const picksFaces = (editor: Editor | null): boolean => editor !== null && "target" in editor
