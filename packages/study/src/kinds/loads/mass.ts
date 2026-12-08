import type { LoadStudy } from "../types"

/** docs/specs/loads-elements-results/05-remote-mass.md fills this in. */
export const MASS_STUDY: LoadStudy<"mass"> = {
  title: "Remote Mass",
  label: "Mass",
  noun: "remote mass",
  short: (c, w) => `Mass ${w.quantity(c.value)} on ${w.at}`,
  sentence: (c, w) => `Carrying a ${w.quantity(c.value)} mass on ${w.at}.`,
  added: (c, w) => `Added mass ${w.quantity(c.value)} on ${w.at}`,
  valueWords: (c, w) => w.quantity(c.value),
  family: null,
  magnitude: null,
  onFaces: false,
  scales: false,
  acts: "point",
  way: "none",
}
