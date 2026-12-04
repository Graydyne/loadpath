import { useEffect } from "react"
import { canRun, matchShortcut } from "../../lib/commands"
import { commandContext } from "./command-context"
import { useUi } from "../../state/ui-store"

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/** Global keyboard shortcuts, all from the command registry. Subscribes to the window (an external system). */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState()
      if (e.key === "Escape" && !ui.paletteOpen) {
        if (ui.mode.kind === "editing") ui.closeEditor()
        else if (ui.mode.kind === "probing") ui.stopProbing()
        else if (ui.selection.length) ui.setSelection([])
        return
      }
      const mod = e.metaKey || e.ctrlKey
      if (typing(e.target) && !mod) return
      if (typing(e.target) && mod && e.key.toLowerCase() === "z") return // let fields undo their own text
      const cmd = matchShortcut(e)
      if (!cmd) return
      const ctx = commandContext()
      e.preventDefault()
      if (!canRun(cmd, ctx)) return
      cmd.run(ctx)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}
