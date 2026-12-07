import { useShallow } from "zustand/react/shallow"
import { selectionLine } from "../../lib/selection-line"
import { tokenFaces } from "../../lib/selection"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"

/**
 * One quiet line at the bottom left, above the triad: what is selected and its area, in words.
 * While a panel is open it reads the panel's selection box, where the area matters most.
 */
export function SelectionLine() {
  const snap = useSession((s) => s.snapshot)
  const faces = useUi(
    useShallow((s) => (s.mode.kind === "editing" ? tokenFaces(s.pick) : s.selection)),
  )
  const line = selectionLine(snap, faces)
  return (
    <p
      role="status"
      title={line ?? undefined}
      data-selection-line
      className="pointer-events-none absolute bottom-[84px] left-4 z-10 max-w-[45cqw] truncate text-xs text-dim tabular-nums"
    >
      {line}
    </p>
  )
}
