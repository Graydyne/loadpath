import type { SupportStudy } from "../types"

/** docs/specs/loads-elements-results/09-elastic-support.md fills this in. */
export const ELASTIC_STUDY: SupportStudy = {
  title: "Elastic Support",
  label: "Elastic",
  noun: "elastic support",
  short: (at) => `Elastic support on ${at}`,
  sentence: (at) => `Resting on something springy at ${at}.`,
  fits: () => true,
  holds: null,
  takesLoad: true,
  holdsAlongFace: false,
  setsNothing: true,
  extraIsWarning: false,
}
