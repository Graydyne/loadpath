import type { ContactKind } from "@loadpath/contracts"
import { BONDED_STUDY } from "./contacts/bonded"
import { FREE_STUDY } from "./contacts/free"
import type { ContactStudy } from "./contacts/types"
import { unbuiltContact } from "./contacts/unbuilt"

/** What each connection kind means to the study, keyed by the contract's CONTACT_KINDS. */
export const CONTACT_STUDY: { readonly [K in ContactKind]: ContactStudy } = {
  bonded: BONDED_STUDY,
  free: FREE_STUDY,
  contact: unbuiltContact("contact"),
  shrinkFit: unbuiltContact("shrinkFit"),
}
