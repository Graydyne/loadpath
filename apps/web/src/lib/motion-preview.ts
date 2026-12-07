import type { Problem } from "@loadpath/contracts"
import { useUi } from "../state/ui-store"

/*
 * An under-held problem's row shows how the part would move: hovering or focusing it draws the
 * free motions on the part (FreeMotionGhost), leaving or blurring it stops. Other rows get
 * nothing, so every list of problems can spread this on its rows.
 */

export interface MotionPreviewProps {
  readonly onPointerEnter?: () => void
  readonly onPointerLeave?: () => void
  readonly onFocus?: () => void
  readonly onBlur?: () => void
}

const hide = () => useUi.getState().showMotions(null)

export function motionPreviewProps(p: Problem): MotionPreviewProps {
  const motions = p.code === "UnderConstrained" ? (p.motions ?? []) : []
  if (motions.length === 0) return {}
  const show = () => useUi.getState().showMotions(motions)
  return { onPointerEnter: show, onPointerLeave: hide, onFocus: show, onBlur: hide }
}
