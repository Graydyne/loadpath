import { LOAD_TITLE } from "@loadpath/study"
import { FORCE_QUANTITY, type LoadUi } from "../types"

export const FORCE_UI: LoadUi = {
  title: LOAD_TITLE.force,
  icon: "force",
  tooltip: "A force spread over the faces.",
  defaultValue: "500 N",
  quantity: FORCE_QUANTITY,
  valueLabel: "Force",
  help: "Total force, spread over the faces. Units like N, kN or lbf; a mass such as 5 kg is taken as its weight.",
  noun: { one: "force", other: "forces" },
}
