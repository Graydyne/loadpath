import { SUPPORT_TITLE } from "@loadpath/study"
import type { SupportEditor } from "../types"

export const PINNED_UI: SupportEditor = {
  title: SUPPORT_TITLE.pinned,
  icon: "hinge",
  tooltip: "Pin a cylindrical face: it can turn about its axis only.",
  // A pin holds whole holes: its axis is the hole's.
  patch: false,
  misfit: "Fixed Hinge needs cylindrical faces such as holes.",
}
