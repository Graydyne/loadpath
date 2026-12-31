import { leaveStudy, refresh } from "./session-store"
import { useUi } from "./ui-store"

/**
 * Another tab is shown: this connection now talks to its session. What was going on in the tab
 * left behind stays with it, and the shown tab's study is read.
 */
export function tabShown(): Promise<void> {
  useUi.getState().leaveStudy()
  leaveStudy()
  return refresh()
}
