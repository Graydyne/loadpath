import { LOAD_TITLE } from "@loadpath/study"
import type { LoadUi } from "../types"

export const PRESSURE_UI: LoadUi = {
  title: LOAD_TITLE.pressure,
  icon: "pressure",
  tooltip: "A pressure normal to the faces.",
  defaultValue: "1 MPa",
  quantity: { dimension: "pressure", sign: "positive" },
  valueLabel: "Pressure",
  help: "Pressure on the faces, in MPa, kPa, psi, bar…",
  noun: { one: "pressure", other: "pressures" },
}
