import type { Author, LoadpathError, Person } from "@loadpath/contracts"
import { Result } from "effect"
import { type Applied, type StudyCommand, applyCommand } from "./apply"
import type { Study } from "./model"

/** Commands applied one after another to a study, none of them committed. */
export interface AppliedBatch {
  /** The study after every command. */
  readonly study: Study
  /** One per command, in order; each step's `study` is the study after it. */
  readonly steps: readonly Applied[]
}

/** The command that failed, by position, and its error. */
export interface StepFailure {
  readonly index: number
  readonly error: LoadpathError
}

/**
 * Fold `commands` over `study` in memory. Pure: the caller commits the result once, or, on a
 * failure, has changed nothing. Each step sees the study the steps before it made, exactly as if
 * the commands had been sent one by one.
 */
export const applyCommands = (
  study: Study,
  commands: readonly StudyCommand[],
  author: Author,
  at: Date = new Date(),
): Result.Result<AppliedBatch, StepFailure> => {
  const steps: Applied[] = []
  let current = study
  for (const [index, command] of commands.entries()) {
    const applied = applyCommand(current, command, author, at)
    if (Result.isFailure(applied)) return Result.fail({ index, error: applied.failure })
    steps.push(applied.success)
    current = applied.success.study
  }
  return Result.succeed({ study: current, steps })
}

/**
 * The same batch, each of its history entries marked approved by `person`: an agent's proposal
 * the person accepted. Entries keep the agent as their author.
 */
export const approvedBatch = (before: Study, batch: AppliedBatch, person: Person): AppliedBatch => {
  const from = before.history.length
  const approve = <E extends { readonly approvedBy?: Person }>(entry: E): E => ({
    ...entry,
    approvedBy: person,
  })
  return {
    study: {
      ...batch.study,
      history: batch.study.history.map((e, i) => (i < from ? e : approve(e))),
    },
    steps: batch.steps.map((s) => ({ ...s, entry: approve(s.entry) })),
  }
}
