import { type ContactStudy, misfit } from "./types"

export const FREE_STUDY: ContactStudy = {
  fits: (i) => {
    if (i.shape === "coincident")
      return misfit("they share faces, and this build cannot yet mesh touching parts apart", true)
    if (i.shape === "overlap") return misfit("they share volume, so they cannot be left free")
    return null
  },
  sentence: (_, pair) => `${pair} are free: not joined, so neither holds the other.`,
  joins: false,
  tally: "apart",
}
