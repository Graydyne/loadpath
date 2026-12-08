import type { SolverError, SolverMesh, Support } from "../types.ts"
import { FIXED_PART } from "./supports/fixed.ts"
import { PINNED_PART } from "./supports/pinned.ts"
import { SLIDING_PART } from "./supports/sliding.ts"
import type { DeckPart, SupportKind, SupportPart } from "./types.ts"

/** What each solver support kind writes, keyed by the request's Support union. */
export const SUPPORT_PARTS: { readonly [K in SupportKind]: SupportPart<K> } = {
  fixed: FIXED_PART,
  sliding: SLIDING_PART,
  pinned: PINNED_PART,
}

/** A support's entry, taking that support (each entry takes its own kind's). */
const partOf = (support: Support): SupportPart<SupportKind> =>
  SUPPORT_PARTS[support.kind] as unknown as SupportPart<SupportKind>

export const checkSupport = (support: Support, index: number): SolverError | undefined =>
  partOf(support).check(support, index)

/** Every support's part, in request order. */
export const supportParts = (mesh: SolverMesh, supports: readonly Support[]): DeckPart[] =>
  supports.map((support, index) => partOf(support).part(support, index, mesh))
