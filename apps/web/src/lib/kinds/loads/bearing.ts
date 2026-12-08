import { LOAD_TITLE } from "@loadpath/study"
import { FORCE_QUANTITY, type LoadEditor } from "../types"

export const BEARING_UI: LoadEditor<"bearing"> = {
  title: LOAD_TITLE.bearing,
  icon: "bearing",
  tooltip: "A pin or bolt pushing on a hole.",
  defaultValue: "1 kN",
  quantity: FORCE_QUANTITY,
  valueLabel: "Force",
  help: "Total bearing force.",
  noun: { one: "bearing load", other: "bearing loads" },
  faces: { label: "Hole", placeholder: "Click a hole, or type hole3" },
  patch: false,
  resets: false,
  draft: ({ value, target, direction, name }) =>
    target === null ? null : { kind: "bearing", value, target, direction, name },
  command: ({ kind, value, target, direction }) => ({
    cmd: "load.add",
    kind,
    value,
    target,
    direction,
  }),
}
