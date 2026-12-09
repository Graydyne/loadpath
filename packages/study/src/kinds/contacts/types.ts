import type { Interface } from "@loadpath/contracts"

/** Why a kind cannot be set on an interface; `later` when a later build can. */
export interface Misfit {
  readonly why: string
  readonly later: boolean
}

export const misfit = (why: string, later = false): Misfit => ({ why, later })

/** What each connection kind means to the study, one file per kind (kinds/contacts/<kind>.ts). */
export interface ContactStudy {
  /** Whether a person can set this kind on an interface of this shape; null when they can. */
  readonly fits: (i: Interface) => Misfit | null
  /** What a contact item of this kind on the pair says ("The base and the cover are bonded…"). */
  readonly sentence: (i: Interface, pair: string) => string
  /** Whether the two bodies are joined in the solve, so one holds the other. */
  readonly joins: boolean
  /** The pairs of this kind in a count: "2 bonded", "1 apart". */
  readonly tally: string
}
