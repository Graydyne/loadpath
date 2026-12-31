import type { SupportStudy } from "../types"

/** docs/specs/loads-elements-results/08-symmetry.md fills this in. */
export const SYMMETRY_STUDY: SupportStudy = {
  title: "Symmetry",
  label: "Symmetry",
  noun: "symmetry plane",
  short: (at) => `Symmetry plane on ${at}`,
  sentence: (at) => `Cut in half at ${at}, held as a plane of symmetry.`,
  fits: () => true,
  holds: null,
  takesLoad: true,
  holdsAlongFace: false,
  setsNothing: true,
  extraIsWarning: false,
}
