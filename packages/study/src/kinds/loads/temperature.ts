import type { LoadStudy } from "../types"

/** docs/specs/study-types/06-temperature-load.md fills this in. */
export const TEMPERATURE_STUDY: LoadStudy<"temperature"> = {
  title: "Temperature",
  label: "Temperature",
  noun: "temperature load",
  short: (c, w) => `Temperature ${w.quantity(c.value)}`,
  sentence: (c, w) => `The whole part at ${w.quantity(c.value)}.`,
  added: (c, w) => `Added temperature ${w.quantity(c.value)}`,
  valueWords: (c, w) => w.quantity(c.value),
  family: null,
  magnitude: null,
  onFaces: false,
  scales: false,
  acts: "body",
  way: "none",
}
