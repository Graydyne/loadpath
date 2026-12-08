import { LOAD_TITLE } from "@loadpath/study"
import { FORCE_QUANTITY, type LoadUi } from "../types"

export const REMOTE_UI: LoadUi = {
  title: LOAD_TITLE.remote,
  icon: "remote",
  tooltip: "A force acting at a point off the part.",
  defaultValue: "200 N",
  quantity: FORCE_QUANTITY,
  valueLabel: "Force",
  help: "Force at the point.",
  noun: { one: "remote force", other: "remote forces" },
}
