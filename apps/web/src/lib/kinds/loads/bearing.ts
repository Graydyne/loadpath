import { LOAD_TITLE } from "@loadpath/study"
import { FORCE_QUANTITY, type LoadUi } from "../types"

export const BEARING_UI: LoadUi = {
  title: LOAD_TITLE.bearing,
  icon: "bearing",
  tooltip: "A pin or bolt pushing on a hole.",
  defaultValue: "1 kN",
  quantity: FORCE_QUANTITY,
  valueLabel: "Force",
  help: "Total bearing force.",
  noun: { one: "bearing load", other: "bearing loads" },
}
