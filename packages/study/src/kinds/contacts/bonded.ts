import { formatNumber } from "@loadpath/contracts"
import { type ContactStudy, misfit } from "./types"

const mm = (v: number): string => `${formatNumber(v, 3)} mm`

export const BONDED_STUDY: ContactStudy = {
  fits: (i) => {
    if (i.shape === "point" || i.shape === "line")
      return misfit(
        `they touch only ${i.shape === "point" ? "at a point" : "along a line"}, and bonding there would make a singular joint`,
      )
    if (i.shape === "overlap" && i.depth === undefined)
      return misfit(
        "they share volume, and only a press fit (a shaft larger than its bore) can be bonded",
      )
    return null
  },
  sentence: (i, pair) => {
    switch (i.shape) {
      case "coincident":
        return `${pair} are bonded where they touch over ${formatNumber(Math.round(i.area))} mm².`
      case "parallelGap":
        return i.distance === 0
          ? `${pair} are bonded where they touch.`
          : `${pair} are bonded across the ${mm(i.distance)} gap.`
      case "coaxial":
        return `${pair} are bonded across the ${mm(i.radialGap)} clearance.`
      case "overlap":
        return `${pair} are bonded as one part, the press fit included.`
      case "point":
      case "line":
        return `${pair} are bonded.`
    }
  },
  joins: true,
  oneSided: false,
  tally: "bonded",
}
