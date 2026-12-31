import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type Outcome, evaluateAll } from "./check.ts"
import { type TaskEvidence, collectEvidence } from "./evidence.ts"
import { type Scorecard, scorecard } from "./scorecard.ts"
import { type CallRecord, type Tally, tally } from "./session.ts"
import type { Task } from "./task.ts"

/*
 * Grading a finished task folder: the final study (final-study.json), the agent's completion
 * (done.json) and the files it wrote, checked against the task, plus what it cost (SimulCost:
 * tool calls and solver time) and what an engineer would ask of it (the scorecard). The same for
 * every runner.
 */

const RESULT_FILE = "result.json"

export interface TaskResult extends Tally, Scorecard {
  readonly task: string
  readonly runner: string
  readonly ok: boolean
  /** Why the task could not be graded at all (no study, no completion); null when it was. */
  readonly error: string | null
  readonly outcomes: readonly Outcome[]
  /** From the first tool call to the completion. */
  readonly wallSeconds: number
}

/** Grade a task from what its run left, with the task as it is now. */
export const gradeEvidence = (
  task: Task,
  runner: string,
  evidence: TaskEvidence,
  /** A runner's own failure (a script step that went wrong): the task fails with it. */
  failure?: string,
): TaskResult => {
  const { completion, study, calls } = evidence
  const outcomes =
    completion === null || study === null
      ? []
      : evaluateAll(task.checks, {
          snapshot: study,
          completion,
          files: new Set(evidence.files),
          reference: task.reference ?? {},
          values: task.values ?? [],
        })
  const error = evidence.problem ?? failure ?? null
  return {
    task: task.id,
    runner,
    ...tally(calls),
    wallSeconds: evidence.wallSeconds,
    ok: error === null && outcomes.every((o) => o.ok),
    error,
    outcomes,
    ...scorecard({
      task,
      completion,
      outcomes,
      calls,
      recordedInterventions: evidence.interventions,
    }),
  }
}

/** Grade a finished task folder, and leave its result there. */
export const grade = async (input: {
  readonly task: Task
  readonly runner: string
  readonly workDir: string
  readonly calls: readonly CallRecord[]
  readonly wallSeconds: number
  readonly failure?: string
}): Promise<TaskResult> => {
  const { task, runner, workDir, calls, wallSeconds, failure } = input
  const evidence = await collectEvidence({ task: task.id, workDir, calls, wallSeconds })
  const result = gradeEvidence(task, runner, evidence, failure)
  await writeFile(join(workDir, RESULT_FILE), `${JSON.stringify(result, null, 2)}\n`)
  return result
}
