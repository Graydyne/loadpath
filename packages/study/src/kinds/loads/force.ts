import { type LoadStudy, onAt } from "../types"

export const FORCE_STUDY: LoadStudy<"force"> = {
  title: "Force",
  label: "Force",
  noun: "force",
  short: (c, w) => `Force ${w.force(c.value)} on ${w.at}, ${w.direction(c.direction)}`,
  sentence: (c, w) => `Loaded by a ${w.force(c.value)} force ${w.way}${onAt(w)}.`,
  added: (c, w) => `Added force ${w.quantity(c.value)} on ${w.at}`,
  valueWords: (c, w) => w.force(c.value),
  family: "force",
  magnitude: "force",
  onFaces: true,
  scales: true,
  acts: "faces",
  way: "direction",
}
