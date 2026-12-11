import type { Draft } from "../lib/draft-preview"
import type { PatchEdit } from "../lib/patch"
import type { Token } from "../lib/selection"
import type { LoadKind, SupportKind } from "../protocol"
import type { InterfaceId, ThermalKind } from "@loadpath/contracts"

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
  /** A heat boundary: a temperature, convection, heat flux or power, radiation. */
  | { readonly kind: "thermal"; readonly target: Target<ThermalKind> }
  | { readonly kind: "mesh" }
  | { readonly kind: "refine"; readonly target: Target<"refine"> }
  | { readonly kind: "study" }
  /** How one pair of bodies meets (the Contact panel), by its interface. */
  | { readonly kind: "contact"; readonly interface: InterfaceId }
  /** A spring, rigid link or bolt (the Connector panel), by its item id. */
  | { readonly kind: "connector"; readonly id: string }
  /** Several items edited together (lib/shared-fields): at least two, of one kind. */
  | { readonly kind: "items"; readonly ids: readonly [string, string, ...string[]] }

/** What the pointer does on the part: preselect faces, fill the open editor, or probe results. */
export type Mode =
  | { readonly kind: "idle" }
  | {
      readonly kind: "editing"
      readonly editor: Editor
      /** What the open item panel's OK would send, drawn on the part until then. */
      readonly draft?: Draft
      /** The load panel's direction taken from the part, and whether a click is choosing it. */
      readonly reference?: Reference
      /** A fixture's or load's patch: the item acts on part of its one face. */
      readonly patch?: PatchEdit
    }
  | { readonly kind: "probing" }

/**
 * A load direction taken from the part: normal to a face, or along an axis or edge. While
 * `picking`, the next click on the part chooses `tokens` instead of adding to the selection box.
 */
export interface Reference {
  readonly by: "normal" | "along"
  readonly tokens: readonly Token[]
  readonly picking: boolean
}

export const IDLE_MODE: Mode = { kind: "idle" }

/** The open editor, or null. */
export const editorOf = (mode: Mode): Editor | null =>
  mode.kind === "editing" ? mode.editor : null

/** The id of the existing item an editor changes, or null for a new item or a study editor. */
export const editedItem = (editor: Editor | null): string | null =>
  editor !== null && "target" in editor ? (editor.target.edit ?? null) : null

/** Whether viewport clicks fill the editor's selection box (item editors have one). */
export const picksFaces = (editor: Editor | null): boolean => editor !== null && "target" in editor
