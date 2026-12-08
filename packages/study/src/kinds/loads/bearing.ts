import { bearingGeometry } from "../../support-geometry"
import { type LoadStudy, onAt } from "../types"

export const BEARING_STUDY: LoadStudy<"bearing"> = {
  title: "Bearing Load",
  label: "Bearing",
  noun: "bearing load",
  short: (c, w) => `Bearing load ${w.force(c.value)} on ${w.at}, ${w.direction(c.direction)}`,
  sentence: (c, w) =>
    `Loaded by a ${w.force(c.value)} bearing load ${w.way}${onAt(w)}, as a pin or bolt presses it.`,
  added: (c, w) => `Added bearing ${w.quantity(c.value)} on ${w.at}`,
  valueWords: (c, w) => w.force(c.value),
  family: "force",
  magnitude: "force",
  onFaces: true,
  scales: true,
  acts: "faces",
  way: "direction",
  // Several holes share it by bearing area; each must be a hole the load pushes across.
  shape: bearingGeometry,
}
