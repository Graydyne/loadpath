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
  /** Shift+arrow: move focus and select the range from the anchor to it. */
  | { readonly focus: string; readonly extend: true }
  | { readonly action: "toggle" | "edit" | "rename" }
  /** Deleting moves focus to the neighbour first so it isn't lost with the row. */
  | { readonly action: "delete"; readonly focus: string | null }

/**
 * The tree's keys by what they do, as `KeyboardEvent.key` names them. `treeKey` and the shortcut
 * sheet (lib/gestures.ts) both read this table, so the sheet cannot list a key the tree ignores.
 */
export const TREE_KEYS = {
  next: ["ArrowDown"],
  previous: ["ArrowUp"],
  first: ["Home"],
  last: ["End"],
  open: ["ArrowRight"],
  close: ["ArrowLeft"],
  edit: ["Enter"],
  rename: ["F2"],
  delete: ["Delete", "Backspace"],
} as const satisfies Record<string, readonly string[]>

export type TreeKeyVerb = keyof typeof TREE_KEYS

const verbOf = (key: string): TreeKeyVerb | null =>
  (Object.keys(TREE_KEYS) as TreeKeyVerb[]).find((v) =>
    (TREE_KEYS[v] as readonly string[]).includes(key),
  ) ?? null

/**
 * The WAI-ARIA tree pattern over the visible rows in order: arrows (with Shift, selecting the range
 * as they go), Home/End, ArrowRight opens or enters, ArrowLeft closes or goes to the parent, Enter
 * edits, F2 renames, Delete removes.
 * Returns null when the key does nothing on this row.
 */
export function treeKey(
  rows: readonly TreeKeyRow[],
  id: string,
  key: string,
  shift = false,
): TreeKeyResult | null {
  const i = rows.findIndex((r) => r.id === id)
  const row = rows[i]
  if (!row) return null
  const at = (j: number) => {
    const r = rows[j]
    return r ? { focus: r.id } : null
  }
  // Shift with an arrow extends the selection as it moves (WAI-ARIA multi-select tree).
  const step = (j: number) => {
    const to = at(j)
    return to !== null && shift ? { ...to, extend: true as const } : to
  }
  switch (verbOf(key)) {
    case "next":
      return step(i + 1)
    case "previous":
      return step(i - 1)
    case "first":
      return at(0)
    case "last":
      return at(rows.length - 1)
    case "open":
      if (!row.toggles) return null
      if (!row.open) return { action: "toggle" }
      return rows[i + 1]?.parentId === row.id ? at(i + 1) : null
    case "close":
      if (row.toggles && row.open) return { action: "toggle" }
      return row.parentId === null ? null : { focus: row.parentId }
    case "edit":
      return row.edits ? { action: "edit" } : null
    case "rename":
      return row.renames ? { action: "rename" } : null
    case "delete":
      return row.deletes
        ? { action: "delete", focus: rows[i + 1]?.id ?? rows[i - 1]?.id ?? null }
        : null
    case null:
      return null
  }
}

/** How an inline rename ends: kept, dropped, or kept and moved to the next or previous row. */
export type RenameEnd =
  | { readonly kind: "commit"; readonly name: string }
  | { readonly kind: "cancel" }
  | { readonly kind: "next" | "prev"; readonly name: string }

/** The rename field's keys, as `KeyboardEvent.key` names them (the sheet reads this table too). */
export const RENAME_KEYS = {
  commit: "Enter",
  cancel: "Escape",
  /** With Shift, the previous row. */
  next: "Tab",
} as const

/** How a key ends the rename of `name`, or null when the field keeps it. */
export function renameEnd(key: string, shift: boolean, name: string): RenameEnd | null {
  switch (key) {
    case RENAME_KEYS.commit:
      return { kind: "commit", name }
    case RENAME_KEYS.cancel:
      return { kind: "cancel" }
    case RENAME_KEYS.next:
      return { kind: shift ? "prev" : "next", name }
    default:
      return null
  }
}

/** The visible row that can be renamed after (or before) `id`, or null at the end. */
export function renameStep(
  rows: readonly TreeKeyRow[],
  id: string,
  dir: "next" | "prev",
): string | null {
  const i = rows.findIndex((r) => r.id === id)
  if (i < 0) return null
  const after = dir === "next" ? rows.slice(i + 1) : rows.slice(0, i).toReversed()
  return after.find((r) => r.renames)?.id ?? null
}
