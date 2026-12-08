import type { LoadStudy } from "../types"

export const PRESSURE_STUDY: LoadStudy<"pressure"> = {
  title: "Pressure",
  label: "Pressure",
  noun: "pressure",
  short: (c, w) => `Pressure ${w.quantity(c.value)} on ${w.at}`,
  sentence: (c, w) =>
    c.value.value > 0
      ? `Loaded by a ${w.quantity(c.value)} pressure pushing into ${w.at}.`
      : `Loaded by a ${w.quantity(c.value)} suction pulling away from ${w.at}.`,
  added: (c, w) => `Added pressure ${w.quantity(c.value)} on ${w.at}`,
  valueWords: (c, w) => w.quantity(c.value),
  family: "pressure",
  magnitude: "pressure",
  onFaces: true,
  scales: true,
  acts: "faces",
  way: "normal",
}
