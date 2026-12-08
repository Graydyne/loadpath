import { plural } from "@loadpath/contracts"
import type { ItemView } from "./study-view"
import type { TreeMenuItem } from "./tree-model"

/*
 * Which study tree rows are selected. One row by default; Shift selects the range from the anchor
 * (the row last picked on its own), ⌘ (Ctrl off a Mac) adds or removes one row, as Penpot's
 * layers and every file list do. Only setup items take part in a range or a toggle: a folder, the
 * part or a result plot is always selected on its own.
 */

/** The selected rows and the anchor a Shift range starts from. Never empty. */
export interface TreeSelection {
  readonly ids: ReadonlySet<string>
  readonly anchor: string
}

/** How a click or key picks: this row only, the range to it, or this row in or out. */
export type SelectGesture = "only" | "range" | "toggle"

/** One row on its own. */
export const onlyRow = (id: string): TreeSelection => ({ ids: new Set([id]), anchor: id })

/** The gesture a click or key makes: Shift for a range, ⌘ (Ctrl elsewhere) to toggle. */
export const gestureOf = (
  e: { readonly shiftKey: boolean; readonly metaKey: boolean; readonly ctrlKey: boolean },
  mac: boolean,
): SelectGesture => (e.shiftKey ? "range" : (mac ? e.metaKey : e.ctrlKey) ? "toggle" : "only")

/**
 * The selection after picking `id` with `how`. `order` is the visible rows top to bottom;
 * `several` says which rows can be selected with others (setup items).
 */
export function selectRow(
  current: TreeSelection | null,
  order: readonly string[],
  id: string,
  how: SelectGesture,
  several: (id: string) => boolean,
): TreeSelection | null {
  const joins = current !== null && several(id) && several(current.anchor)
  if (how === "only" || !joins) return onlyRow(id)
  if (how === "toggle") {
    const ids = new Set(current.ids)
    if (!ids.delete(id)) ids.add(id)
    if (ids.size === 0) return null
    return { ids, anchor: ids.has(id) ? id : (ids.values().next().value ?? id) }
  }
  const from = order.indexOf(current.anchor)
  const to = order.indexOf(id)
  if (from === -1 || to === -1) return onlyRow(id)
  const range = order.slice(Math.min(from, to), Math.max(from, to) + 1).filter(several)
  return { ids: new Set(range), anchor: current.anchor }
}

/** The selected rows in tree order (what a bulk action acts on). */
export const selectedInOrder = (
  selection: TreeSelection | null,
  order: readonly string[],
): string[] => (selection === null ? [] : order.filter((id) => selection.ids.has(id)))

/**
 * The menu of a row in a selection of several items: edit them together when they share a
 * Properties panel (`editable`), then Suppress or Unsuppress and Delete, each one change for all.
 * Rename names one item, so it is not offered.
 */
export function bulkMenu(
  items: readonly Pick<ItemView, "suppressed">[],
  editable: boolean,
): readonly TreeMenuItem[] {
  const n = plural(items.length, { one: "item", other: "items" })
  const allSuppressed = items.every((i) => i.suppressed)
  return [
    ...(editable
      ? [
          {
            label: `Edit ${n}`,
            icon: "square-dashed-mouse-pointer",
            action: { type: "edit" },
          } as const,
        ]
      : []),
    {
      label: allSuppressed ? `Unsuppress ${n}` : `Suppress ${n}`,
      icon: allSuppressed ? "view" : "square",
      action: { type: "suppress", suppressed: !allSuppressed, several: true },
    },
    {
      label: `Delete ${n}`,
      icon: "circle-x",
      shortcut: "delete",
      danger: true,
      separatorBefore: true,
      action: { type: "delete" },
    },
  ]
}
