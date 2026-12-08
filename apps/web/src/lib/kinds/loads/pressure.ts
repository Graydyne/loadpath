import { LOAD_TITLE } from "@loadpath/study"
import { FACES_BOX, type LoadEditor } from "../types"

export const PRESSURE_UI: LoadEditor<"pressure"> = {
  title: LOAD_TITLE.pressure,
  icon: "pressure",
  tooltip: "A pressure normal to the faces.",
  defaultValue: "1 MPa",
  quantity: { dimension: "pressure", sign: "positive" },
  valueLabel: "Pressure",
  help: "Pressure on the faces, in MPa, kPa, psi, bar…",
  noun: { one: "pressure", other: "pressures" },
  faces: FACES_BOX,
  patch: true,
  resets: false,
  // Pull out is a negative pressure: suction.
  draft: ({ value, reversed, target, name }) =>
    target === null
      ? null
      : { kind: "pressure", value: reversed ? `-${value}` : value, target, name },
  command: ({ kind, value, target }) => ({ cmd: "load.add", kind, value, target }),
}
