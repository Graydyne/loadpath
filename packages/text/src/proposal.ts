import { type ProposalSnapshot, authorName } from "@loadpath/contracts"
import { plural } from "./numbers.ts"

/*
 * A proposal in words for the agent that made it: where it is, and what to do next. The MCP
 * study_apply reply and study_snapshot say the same thing.
 */

/** What a waiting proposal asks of the person, for the agent to say in its chat. */
export const waitingSentence = (p: Pick<ProposalSnapshot, "changes">): string =>
  `Waiting in Loadpath: accept or reject ${plural(p.changes.length, "change")}.`

export const formatProposal = (p: ProposalSnapshot): string => {
  const what = plural(p.commands.length, "change")
  switch (p.status.state) {
    case "pending":
      return `Proposal ${p.id} (${what}) by ${authorName(p.by)} is waiting for the user's answer in the app; nothing is applied yet. Tell them now, in one plain sentence: "${waitingSentence(p)}"`
    case "accepted":
      return `${p.status.by.name} accepted proposal ${p.id}: ${what} applied as one change, credited to ${authorName(p.by)} and approved by ${p.status.by.name}.`
    case "rejected":
      return `${p.status.by.name} rejected proposal ${p.id}; nothing was applied. ${
        p.status.reason === null
          ? "No reason given: ask the user what to change."
          : `Reason: "${p.status.reason}"`
      }`
    case "stale":
      return `Proposal ${p.id} was dropped unapplied: the setup changed before the user answered. Read study_snapshot, then propose again if it still applies.`
  }
}
