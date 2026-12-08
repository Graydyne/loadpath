import { LOAD_TITLE } from "@loadpath/study"
import { FACES_BOX, FORCE_QUANTITY, type LoadEditor } from "../types"

export const REMOTE_UI: LoadEditor<"remote"> = {
  title: LOAD_TITLE.remote,
  icon: "remote",
  tooltip: "A force acting at a point off the part.",
  defaultValue: "200 N",
  quantity: FORCE_QUANTITY,
  valueLabel: "Force",
  help: "Force at the point.",
  noun: { one: "remote force", other: "remote forces" },
  faces: FACES_BOX,
  patch: false,
  resets: false,
  // A remote load spreads over whole faces: never a patch.
  draft: ({ value, faces, direction, point, name }) =>
    faces === null ? null : { kind: "remote", value, target: faces, direction, point, name },
  command: ({ kind, value, target, direction, point }) => ({
    cmd: "load.add",
    kind,
    value,
    target,
    direction,
    point,
  }),
}
