import { useRef, useState, type KeyboardEvent } from "react"
import { treeKey, type TreeKeyRow } from "./tree-keys"

/** A verb the keyboard sends to a row; `treeKey` only returns one the row offers. */
export type TreeKeyAction = "toggle" | "edit" | "rename" | "delete"

export interface TreeKeyboard {
  /** The one row in the tab order. */
  readonly activeId: string | null
  /** Ref callback that registers a row's element for programmatic focus. */
  register(id: string): (el: HTMLElement | null) => void
  onKeyDown(id: string): (e: KeyboardEvent<HTMLElement>) => void
  onFocus(id: string): () => void
  focus(id: string): void
  /** The row's element while it is shown. */
  elementOf(id: string): HTMLElement | undefined
}

/** Roving focus over the visible rows (WAI-ARIA tree pattern): one tab stop, arrows move it. */
export function useTreeKeyboard(
  rows: readonly TreeKeyRow[],
  onAction: (id: string, action: TreeKeyAction) => void,
  /** Shift+arrow reached `to`: select the range from the anchor to it. */
  onExtend?: (to: string) => void,
): TreeKeyboard {
  const [active, setActive] = useState<string | null>(null)
  const els = useRef(new Map<string, HTMLElement>())
  const activeId = rows.some((r) => r.id === active) ? active : (rows[0]?.id ?? null)

  const focus = (id: string) => {
    setActive(id)
    els.current.get(id)?.focus()
  }

  return {
    activeId,
    focus,
    elementOf: (id) => els.current.get(id),
    register: (id) => (el) => {
      if (el) els.current.set(id, el)
      else els.current.delete(id)
    },
    onFocus: (id) => () => setActive(id),
    onKeyDown: (id) => (e) => {
      // Keys typed into the row's own controls (rename input, menu button) are theirs.
      if (e.target !== e.currentTarget) return
      const result = treeKey(rows, id, e.key, e.shiftKey)
      if (!result) return
      e.preventDefault()
      if (!("action" in result)) {
        focus(result.focus)
        if ("extend" in result) onExtend?.(result.focus)
        return
      }
      // Deleting moves focus to the neighbour first, so it isn't lost with the row.
      if (result.action === "delete" && result.focus) focus(result.focus)
      onAction(id, result.action)
    },
  }
}
