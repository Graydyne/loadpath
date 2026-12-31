import {
  type Author,
  type LoadpathError,
  type ProposalAccept,
  type ProposalId,
  type ProposalReject,
  type ProposalSnapshot,
  type ProposalStatus,
  type SetupCommand,
  type StudyApplied,
  encodeCommand,
  loadpathError,
  makeProposalId,
  stepError,
} from "@loadpath/contracts"
import {
  type AppliedBatch,
  type Study,
  applyCommands,
  approvedBatch,
  commit,
  intentOf,
  checkStudy,
  itemSnapshot,
} from "@loadpath/study"
import { Result } from "effect"
import { batchApplied } from "./applied.ts"
import { moveTo } from "./present.ts"
import type { Call, Core, Outcome, PersonCall } from "./state.ts"

/*
 * Proposals: study.apply with propose folds the commands like any batch, but commits nothing; the
 * person accepts (one change, credited to the agent and approved by them) or rejects it. A
 * pending proposal belongs to the study it was made against, so any other change to the setup
 * drops it (`dropMovedProposal`, run on every session change): it cannot be accepted onto a study
 * it was not shown on.
 */

/** The session's latest proposal. Only `status.state === "pending"` can be answered. */
export interface Proposal {
  readonly id: ProposalId
  readonly by: Author
  readonly at: string
  /** The snapshot version that first showed it. */
  readonly version: number
  /** The study it was made against. */
  readonly base: Study
  readonly commands: readonly SetupCommand[]
  /** What the person is shown: the batch folded over `base`. */
  readonly folded: AppliedBatch
  readonly status: ProposalStatus
  /** The study when it stopped waiting: an identical proposal on it gets this answer again. */
  readonly settledOn: Study | null
}

const stale = (message: string): LoadpathError =>
  loadpathError(
    "ProposalStale",
    message,
    "Nothing was changed. Look at the setup as it is now; the agent can propose again.",
  )

const sameCommands = (a: readonly SetupCommand[], b: readonly SetupCommand[]): boolean =>
  JSON.stringify(a.map(encodeCommand)) === JSON.stringify(b.map(encodeCommand))

/**
 * The same proposal asked for again (an agent waiting once more): answer with the one there is,
 * while it waits or once answered on the study as it is now. A stale one is never the answer: the
 * study moved, so the same commands make a new proposal on it.
 */
const attachable = (
  p: Proposal | null,
  by: Author,
  commands: readonly SetupCommand[],
  now: Study,
) =>
  p !== null &&
  p.by.kind === by.kind &&
  p.by.name === by.name &&
  sameCommands(p.commands, commands) &&
  p.status.state !== "stale" &&
  (p.status.state === "pending" ? p.base === now : p.settledOn === now)

/** Set the proposal's status, with the study it stopped waiting on. */
const settle = (core: Core, p: Proposal, status: ProposalStatus, on: Study): Proposal => {
  const next = { ...p, status, settledOn: on }
  core.proposal = next
  return next
}

/** A pending proposal whose study moved is stale. Run after every change to the session. */
export const dropMovedProposal = (core: Core): void => {
  const p = core.proposal
  if (p === null || p.status.state !== "pending" || p.base === core.timeline.present) return
  settle(core, p, { state: "stale" }, core.timeline.present)
  core.emit({ type: "proposal.changed", id: p.id, state: "stale" })
}

/**
 * study.apply with propose: keep the folded batch as the session's proposal (replacing a pending
 * one, which goes stale) and change nothing else. The same commands proposed again on the same
 * study by the same agent attach to the proposal there is.
 */
export const propose = (
  core: Core,
  commands: readonly SetupCommand[],
  folded: AppliedBatch,
  { author, events }: Call,
): { readonly id: ProposalId; readonly version: number } => {
  const before = core.proposal
  const present = core.timeline.present
  if (before !== null && attachable(before, author, commands, present))
    return { id: before.id, version: before.version }
  if (before !== null && before.status.state === "pending") {
    settle(core, before, { state: "stale" }, present)
    core.emit({ type: "proposal.changed", id: before.id, state: "stale" }, events)
  }
  core.proposalCount += 1
  const id = makeProposalId(core.proposalCount)
  core.proposal = {
    id,
    by: author,
    at: core.platform.now(),
    version: core.version() + 1,
    base: present,
    commands,
    folded,
    status: { state: "pending" },
    settledOn: null,
  }
  core.changed()
  core.emit({ type: "proposal.changed", id, state: "pending" }, events)
  return { id, version: core.version() }
}

/** The pending proposal named `id`, or why it cannot be answered. */
const waiting = (core: Core, id: ProposalId): Result.Result<Proposal, LoadpathError> => {
  const p = core.proposal
  if (p === null || p.id !== id) return Result.fail(stale(`Proposal ${id} is no longer waiting.`))
  switch (p.status.state) {
    case "pending":
      return p.base === core.timeline.present
        ? Result.succeed(p)
        : Result.fail(stale(`The setup changed after ${p.by.name} proposed ${id}.`))
    case "stale":
      return Result.fail(stale(`The setup changed after ${p.by.name} proposed ${id}.`))
    case "accepted":
      return Result.fail(stale(`Proposal ${id} was already accepted.`))
    case "rejected":
      return Result.fail(stale(`Proposal ${id} was already rejected.`))
  }
}

/**
 * proposal.accept: apply the proposal's commands to the study they were shown on, as one change.
 * Each history entry keeps the agent as its author and records the person who approved it.
 */
export const acceptProposal = (
  core: Core,
  command: ProposalAccept,
  { author, events }: PersonCall,
): Outcome<StudyApplied> => {
  const found = waiting(core, command.id)
  if (Result.isFailure(found)) return Result.fail(found.failure)
  const p = found.success
  const folded = applyCommands(p.base, p.commands, p.by)
  if (Result.isFailure(folded)) {
    const { index, error } = folded.failure
    return Result.fail(stepError(error, index, p.commands[index]?.cmd ?? "?"))
  }
  const batch = approvedBatch(p.base, folded.success, author)
  moveTo(core, commit(core.timeline, batch.study))
  settle(core, p, { state: "accepted", by: author }, batch.study)
  core.changed()
  for (const step of batch.steps) core.emit({ type: "command.applied", entry: step.entry }, events)
  core.emit({ type: "proposal.changed", id: p.id, state: "accepted" }, events)
  return Result.succeed(batchApplied(batch, p.commands, { dryRun: false }))
}

/** proposal.reject: nothing changes; the reason is kept for the agent. */
export const rejectProposal = (
  core: Core,
  command: ProposalReject,
  { author, events }: PersonCall,
): Outcome<ProposalSnapshot> => {
  const found = waiting(core, command.id)
  if (Result.isFailure(found)) return Result.fail(found.failure)
  const reason = command.reason === undefined || command.reason === "" ? null : command.reason
  const next = settle(
    core,
    found.success,
    { state: "rejected", by: author, reason },
    core.timeline.present,
  )
  core.changed()
  core.emit({ type: "proposal.changed", id: next.id, state: "rejected" }, events)
  return Result.succeed(proposalSnapshot(core, next))
}

/** The proposal as the snapshot shows it. */
export const proposalSnapshot = (core: Core, p: Proposal): ProposalSnapshot => {
  const { study, steps } = p.folded
  const changed = study.items.filter((i) => !p.base.items.includes(i))
  return {
    id: p.id,
    by: p.by,
    at: p.at,
    version: p.version,
    revision: core.revision(p.base),
    commands: p.commands.map(encodeCommand),
    changes: steps.map((s) => s.entry.sentence),
    items: changed.map((i) => itemSnapshot(study, i)),
    intent: intentOf(study),
    problems: checkStudy(study),
    status: p.status,
  }
}
