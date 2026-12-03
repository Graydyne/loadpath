/** What the keyboard model needs to know about one visible row of a tree. */
export interface TreeKeyRow {
  readonly id: string
  readonly parentId: string | null
  readonly open?: boolean
  /** Has children that can be shown or hidden. */
  readonly toggles?: boolean
  readonly edits?: boolean
  readonly renames?: boolean
  readonly deletes?: boolean
}

export type TreeKeyResult =
  | { readonly focus: string }
  | { readonly action: "toggle" | "edit" | "rename" }
  /** Deleting moves focus to the neighbour first so it isn't lost with the row. */
  | { readonly action: "delete"; readonly focus: string | null }

/**
 * The WAI-ARIA tree pattern over the visible rows in order: arrows, Home/End, ArrowRight opens or
 * enters, ArrowLeft closes or goes to the parent, Enter edits, F2 renames, Delete removes.
 * Returns null when the key does nothing on this row.
 */
export function treeKey(
  rows: readonly TreeKeyRow[],
  id: string,
  key: string,
): TreeKeyResult | null {
  const i = rows.findIndex((r) => r.id === id)
  const row = rows[i]
  if (!row) return null
  const at = (j: number) => {
    const r = rows[j]
    return r ? { focus: r.id } : null
  }
  switch (key) {
    case "ArrowDown":
      return at(i + 1)
    case "ArrowUp":
      return at(i - 1)
    case "Home":
      return at(0)
    case "End":
      return at(rows.length - 1)
    case "ArrowRight":
      if (!row.toggles) return null
      if (!row.open) return { action: "toggle" }
      return rows[i + 1]?.parentId === row.id ? at(i + 1) : null
    case "ArrowLeft":
      if (row.toggles && row.open) return { action: "toggle" }
      return row.parentId === null ? null : { focus: row.parentId }
    case "Enter":
      return row.edits ? { action: "edit" } : null
    case "F2":
      return row.renames ? { action: "rename" } : null
    case "Delete":
    case "Backspace":
      return row.deletes
        ? { action: "delete", focus: rows[i + 1]?.id ?? rows[i - 1]?.id ?? null }
        : null
    default:
      return null
  }
}
