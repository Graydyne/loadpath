import { SUPPORT_TITLE } from "@loadpath/study"
import type { SupportEditor } from "../types"

export const SLIDING_UI: SupportEditor = {
  title: SUPPORT_TITLE.sliding,
  icon: "roller",
  tooltip: "Let the faces slide in their plane; no movement through them.",
  patch: true,
  misfit: "Roller/Slider needs flat faces. For a hole, use Fixed Hinge.",
}
