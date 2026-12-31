import type { SupportStudy } from "../types"

/** docs/specs/loads-elements-results/06-per-direction-fixtures.md fills this in. */
export const COMPONENTS_STUDY: SupportStudy = {
  title: "Fixture by Direction",
  label: "Directional",
  noun: "directional support",
  short: (at) => `Directional support on ${at}`,
  sentence: (at) => `Held in chosen directions at ${at}.`,
  fits: () => true,
  holds: null,
  takesLoad: true,
  holdsAlongFace: false,
  setsNothing: false,
  extraIsWarning: false,
}
