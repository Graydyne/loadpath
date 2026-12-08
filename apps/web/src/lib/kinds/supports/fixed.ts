import { SUPPORT_TITLE } from "@loadpath/study"
import type { SupportEditor } from "../types"

export const FIXED_UI: SupportEditor = {
  title: SUPPORT_TITLE.fixed,
  icon: "fixed",
  tooltip: "Hold the faces still: no movement in any direction.",
  patch: true,
  misfit: null,
}
