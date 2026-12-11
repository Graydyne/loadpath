import { formatNumber } from "@loadpath/contracts"
import { type ContactStudy, misfit } from "./types"

/** Contact (assemblies spec 05): the pair pushes but does not pull, and slides unless friction holds it. */
export const CONTACT_PAIR_STUDY: ContactStudy = {
  fits: (i) =>
    i.shape === "overlap"
      ? misfit(
          i.depth === undefined
            ? "they share volume, and contact needs faces that touch or face each other"
            : "they overlap as a press fit, which a shrink fit models, not contact",
        )
      : null,
  sentence: (_, pair, friction) =>
    friction === null
      ? `${pair} are in contact: they push on each other but can separate, and slide freely (frictionless, because no friction coefficient was given).`
      : `${pair} are in contact: they push on each other but can separate, and slide once the shear passes ${formatNumber(friction, 3)} times the pressure (friction ${formatNumber(friction, 3)}).`,
  joins: false,
  oneSided: true,
  tally: "in contact",
}
