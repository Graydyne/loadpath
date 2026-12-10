import { CONTACT_KIND, type ContactKind } from "@loadpath/contracts"
import { type ContactStudy, misfit } from "./types"

/** A kind declared ahead of its spec: nothing fits it until that spec builds it. */
export const unbuiltContact = (kind: ContactKind, oneSided: boolean): ContactStudy => ({
  fits: () => misfit(`this build cannot model ${CONTACT_KIND[kind].noun} yet`, true),
  sentence: (_, pair) => `${pair} are set to ${CONTACT_KIND[kind].noun}.`,
  joins: false,
  oneSided,
  tally: CONTACT_KIND[kind].noun.replace(/^an? /, ""),
})
