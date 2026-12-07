import type { ProposalSnapshot, StudySnapshot } from "../protocol"

/*
 * What the app shows of the session's proposal: a pending one always (ghosts on the model and the
 * proposal panel), a rejected or dropped one until the person closes it, an accepted one never
 * (its changes are in the tree and the history).
 */

export type ShownProposal = ProposalSnapshot & {
  readonly status: Exclude<ProposalSnapshot["status"], { readonly state: "accepted" }>
}

export function shownProposal(
  snap: Pick<StudySnapshot, "proposal"> | null,
  dismissed: string | null,
): ShownProposal | null {
  const p = snap?.proposal ?? null
  if (p === null) return null
  const { status } = p
  if (status.state === "accepted") return null
  if (status.state !== "pending" && p.id === dismissed) return null
  return { ...p, status }
}

/** The proposal whose items are drawn as ghosts: only one still waiting for an answer. */
export const pendingProposal = (snap: Pick<StudySnapshot, "proposal"> | null) =>
  snap?.proposal?.status.state === "pending" ? snap.proposal : null
