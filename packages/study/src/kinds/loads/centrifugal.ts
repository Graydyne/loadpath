import type { LoadStudy } from "../types"

/** docs/specs/loads-elements-results/03-centrifugal.md fills this in. */
export const CENTRIFUGAL_STUDY: LoadStudy<"centrifugal"> = {
  title: "Centrifugal",
  label: "Centrifugal",
  noun: "spin",
  short: (c, w) => `Spinning at ${w.quantity(c.value)}`,
  sentence: (c, w) => `Spinning at ${w.quantity(c.value)}, every point pulled outward.`,
  added: (c, w) => `Added spin ${w.quantity(c.value)}`,
  valueWords: (c, w) => w.quantity(c.value),
  family: null,
  magnitude: null,
  onFaces: false,
  scales: false,
  acts: "body",
  way: "none",
}
