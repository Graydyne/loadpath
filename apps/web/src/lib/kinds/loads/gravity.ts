import { LOAD_TITLE } from "@loadpath/study"
import type { LoadUi } from "../types"

export const GRAVITY_UI: LoadUi = {
  title: LOAD_TITLE.gravity,
  icon: "gravity",
  tooltip: "The part's own weight.",
  defaultValue: "9.81 m/s^2",
  quantity: { dimension: "acceleration", sign: "positive" },
  valueLabel: "Acceleration",
  help: "Acceleration due to gravity.",
  noun: { one: "gravity load", other: "gravity loads" },
}
