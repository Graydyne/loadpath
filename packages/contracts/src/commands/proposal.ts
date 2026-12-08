import { type Brand, Schema } from "effect"

/*
 * Proposals: setup changes an agent asks a person to approve (study.apply with propose: true).
 * The person answers on the model with proposal.accept or proposal.reject; only a person can send
 * either (HUMAN_ONLY_COMMANDS in the catalog).
 */

/** A proposal: "p-1", "p-2", numbered in the order they were made in a session, never reused. */
export type ProposalId = string & Brand.Brand<"ProposalId">

export const ProposalIdSchema = Schema.String.check(
  Schema.isPattern(/^p-[1-9][0-9]*$/, {
    message: 'Proposal ids look like "p-1"; the snapshot\'s proposal names the waiting one.',
  }),
).pipe(Schema.brand("ProposalId"))

export const makeProposalId = (n: number): ProposalId => ProposalIdSchema.make(`p-${n}`)

/**
 * Where a proposal is: waiting for the person, accepted, rejected, or stale (the setup changed
 * after it was made, so it was dropped unapplied). Only "pending" can be answered.
 */
export const PROPOSAL_STATES = ["pending", "accepted", "rejected", "stale"] as const
export type ProposalState = (typeof PROPOSAL_STATES)[number]

/** The longest reason a person may give for a rejection, in characters. */
export const PROPOSAL_REASON_MAX = 2000

/** Apply the waiting proposal's commands, exactly as shown, as one change. */
export const ProposalAcceptSchema = Schema.Struct({
  cmd: Schema.Literal("proposal.accept"),
  id: ProposalIdSchema,
})

/** Turn the waiting proposal down; the reason, when given, reaches the agent that proposed it. */
export const ProposalRejectSchema = Schema.Struct({
  cmd: Schema.Literal("proposal.reject"),
  id: ProposalIdSchema,
  reason: Schema.optionalKey(
    Schema.Trim.check(Schema.isMaxLength(PROPOSAL_REASON_MAX)).annotate({
      description: "Why, in the person's words, for the agent. Optional.",
    }),
  ),
})

/** Every proposal command, for the session command union. */
export const PROPOSAL_COMMANDS = [ProposalAcceptSchema, ProposalRejectSchema] as const

export type ProposalAccept = typeof ProposalAcceptSchema.Type
export type ProposalReject = typeof ProposalRejectSchema.Type
