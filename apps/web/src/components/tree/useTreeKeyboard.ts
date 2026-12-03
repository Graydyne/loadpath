import { useRef, useState, type KeyboardEvent } from "react"
import { treeKey, type TreeKeyRow } from "./tree-keys"

/** Handlers a row offers to the keyboard; a key only works where its handler exists. */
export interface TreeKeyHandlers {
  readonly onToggle?: (() => void) | undefined
  readonly onEdit?: (() => void) | undefined
  readonly onRename?: (() => void) | undefined
  readonly onDelete?: (() => void) | undefined
}

export interface TreeKeyboard {
  /** The one row in the tab order. */
  readonly activeId: string | null
  /** Ref callback that registers a row's element for programmatic focus. */
  register(id: string): (el: HTMLElement | null) => void
  onKeyDown(id: string): (e: KeyboardEvent<HTMLElement>) => void
  onFocus(id: string): () => void
  focus(id: string): void
}

/** Roving focus over the visible rows (WAI-ARIA tree pattern): one tab stop, arrows move it. */
export function useTreeKeyboard(
  rows: readonly (TreeKeyRow & { readonly handlers: TreeKeyHandlers })[],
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
    register: (id) => (el) => {
      if (el) els.current.set(id, el)
      else els.current.delete(id)
    },
    onFocus: (id) => () => setActive(id),
    onKeyDown: (id) => (e) => {
      // Keys typed into the row's own controls (rename input, menu button) are theirs.
      if (e.target !== e.currentTarget) return
      const result = treeKey(rows, id, e.key)
      if (!result) return
      e.preventDefault()
      const h = rows.find((r) => r.id === id)?.handlers
      if ("action" in result) {
        if (result.action === "delete") {
          if (result.focus) focus(result.focus)
          h?.onDelete?.()
        } else if (result.action === "toggle") h?.onToggle?.()
        else if (result.action === "edit") h?.onEdit?.()
        else h?.onRename?.()
        return
      }
      focus(result.focus)
    },
  }
}
