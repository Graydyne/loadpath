import type { CandidateRecord } from "@loadpath/contracts"

/** What the session holds of the design loop (candidates.ts records, keeps and judges it). */
export interface Candidates {
  /** The number the next new version gets. */
  readonly next: number
  readonly records: readonly CandidateRecord[]
  /** The best candidate's number before the last record was taken: "still" or "now". */
  readonly lastBest: number | null
}

export const NO_CANDIDATES: Candidates = { next: 1, records: [], lastBest: null }
