import type { LoadStudy } from "../types"

/** Room temperature: where a temperature load is stress-free unless it says (spec 06 §3). */
const ROOM = "20 °C"

/** docs/specs/study-types/06-temperature-load.md: the whole part at one temperature. */
export const TEMPERATURE_STUDY: LoadStudy<"temperature"> = {
  title: "Temperature",
  label: "Temperature",
  noun: "temperature load",
  short: (c, w) =>
    `Temperature ${w.quantity(c.value)}, stress-free at ${c.reference === undefined ? ROOM : w.quantity(c.reference)}`,
  sentence: (c, w) =>
    `The whole part at ${w.quantity(c.value)}, stress-free at ${c.reference === undefined ? ROOM : w.quantity(c.reference)}.`,
  added: (c, w) => `Added temperature ${w.quantity(c.value)}`,
  valueWords: (c, w) => w.quantity(c.value),
  family: null,
  magnitude: null,
  onFaces: false,
  scales: false,
  acts: "body",
  way: "none",
}
