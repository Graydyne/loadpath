import type { SupportKind } from "@loadpath/contracts"
import { COMPONENTS_REQUEST } from "./supports/components.ts"
import { ELASTIC_REQUEST } from "./supports/elastic.ts"
import { FIXED_REQUEST } from "./supports/fixed.ts"
import { PINNED_REQUEST } from "./supports/pinned.ts"
import { REMOTE_SUPPORT_REQUEST } from "./supports/remote.ts"
import { SLIDING_REQUEST } from "./supports/sliding.ts"
import { SYMMETRY_REQUEST } from "./supports/symmetry.ts"
import type { SupportRequest } from "./types.ts"

/** How each fixture kind becomes solver supports, keyed by the contract's SUPPORT_KINDS. */
export const SUPPORT_REQUEST: { readonly [K in SupportKind]: SupportRequest } = {
  fixed: FIXED_REQUEST,
  sliding: SLIDING_REQUEST,
  pinned: PINNED_REQUEST,
  components: COMPONENTS_REQUEST,
  symmetry: SYMMETRY_REQUEST,
  elastic: ELASTIC_REQUEST,
  remote: REMOTE_SUPPORT_REQUEST,
}
