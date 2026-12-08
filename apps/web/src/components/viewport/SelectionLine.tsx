import { useShallow } from "zustand/react/shallow"
import { selectionLine } from "../../lib/selection-line"
import { tokenFaces } from "../../lib/selection"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"

/**
 * One quiet line at the bottom left, above the triad: what is selected and its area, in words.
 * While a panel is open it reads the panel's selection box, where the area matters most. It is the
 * foot of the left overlay column (Viewport), so the tree and the legend make room for it; its
 * clicks go through to the part (`!` over the column's `*:pointer-events-auto`).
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
      className="pointer-events-none! mt-auto max-w-[45cqw] shrink-0 truncate pl-1 text-xs text-dim tabular-nums"
    >
      {line}
    </p>
  )
}
