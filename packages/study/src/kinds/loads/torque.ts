import type { LoadStudy } from "../types"

/** docs/specs/loads-elements-results/02-torque.md fills this in. */
export const TORQUE_STUDY: LoadStudy<"torque"> = {
  title: "Torque",
  label: "Torque",
  noun: "torque",
  short: (c, w) => `Torque ${w.quantity(c.value)} on ${w.at}`,
  sentence: (c, w) => `Twisted by a ${w.quantity(c.value)} torque on ${w.at}.`,
  added: (c, w) => `Added torque ${w.quantity(c.value)} on ${w.at}`,
  valueWords: (c, w) => w.quantity(c.value),
  family: null,
  magnitude: null,
  onFaces: true,
  scales: true,
  acts: "faces",
  way: "none",
}
