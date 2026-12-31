import type { SupportStudy } from "../types"

/** docs/specs/loads-elements-results/04-remote-moment-and-rigid.md fills this in. */
export const REMOTE_SUPPORT_STUDY: SupportStudy = {
  title: "Remote Support",
  label: "Remote",
  noun: "remote support",
  short: (at) => `Remote support on ${at}`,
  sentence: (at) => `Held through a point joined rigidly to ${at}.`,
  fits: () => true,
  holds: null,
  takesLoad: true,
  holdsAlongFace: true,
  setsNothing: false,
  extraIsWarning: false,
}
