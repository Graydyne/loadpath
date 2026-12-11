import { type ContactStudy, misfit } from "./types"

/** Free (assemblies spec 04): touching faces are unzipped, so neither body holds the other. */
export const FREE_STUDY: ContactStudy = {
  fits: (i) =>
    i.shape === "overlap" ? misfit("they share volume, so they cannot be left free") : null,
  sentence: (_, pair) => `${pair} are free: not joined, so neither holds the other.`,
  joins: false,
  oneSided: false,
  tally: "apart",
}
