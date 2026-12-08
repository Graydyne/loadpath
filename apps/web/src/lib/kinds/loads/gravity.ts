import { LOAD_TITLE } from "@loadpath/study"
import { directionVector } from "../../direction"
import { FACES_BOX, type LoadEditor } from "../types"

export const GRAVITY_UI: LoadEditor<"gravity"> = {
  title: LOAD_TITLE.gravity,
  icon: "gravity",
  tooltip: "The part's own weight.",
  defaultValue: "9.81 m/s^2",
  quantity: { dimension: "acceleration", sign: "positive" },
  valueLabel: "Acceleration",
  help: "Acceleration due to gravity.",
  noun: { one: "gravity load", other: "gravity loads" },
  faces: FACES_BOX,
  patch: false,
  resets: true,
  // Gravity takes an axis or a vector, never a direction from the part.
  draft: ({ value, direction, name }) => ({
    kind: "gravity",
    value,
    direction: directionVector(direction) ?? [0, 0, -1],
    name,
  }),
  command: ({ kind, value, direction }) => ({ cmd: "load.add", kind, value, direction }),
}
