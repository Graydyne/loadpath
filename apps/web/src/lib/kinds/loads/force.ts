import { LOAD_TITLE } from "@loadpath/study"
import { FACES_BOX, FORCE_QUANTITY, type LoadEditor } from "../types"

export const FORCE_UI: LoadEditor<"force"> = {
  title: LOAD_TITLE.force,
  icon: "force",
  tooltip: "A force spread over the faces.",
  defaultValue: "500 N",
  quantity: FORCE_QUANTITY,
  valueLabel: "Force",
  help: "Total force, spread over the faces. Units like N, kN or lbf; a mass such as 5 kg is taken as its weight.",
  noun: { one: "force", other: "forces" },
  faces: FACES_BOX,
  patch: true,
  resets: false,
  draft: ({ value, target, direction, name }) =>
    target === null ? null : { kind: "force", value, target, direction, name },
  command: ({ kind, value, target, direction }) => ({
    cmd: "load.add",
    kind,
    value,
    target,
    direction,
  }),
}
