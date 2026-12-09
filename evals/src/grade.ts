import { readdir, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Result } from "effect"
import { type Outcome, evaluateAll } from "./check.ts"
import { COMPLETION_FILE, type Completion, readCompletion } from "./completion.ts"
import { countInterventions } from "./interventions.ts"
import { type Scorecard, scorecard } from "./scorecard.ts"
import { type CallRecord, SNAPSHOT_FILE, type Tally, tally } from "./session.ts"
import { readSnapshot } from "./snapshot.ts"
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

const nonEmptyFiles = async (dir: string): Promise<ReadonlySet<string>> => {
  const names = await readdir(dir)
  const sizes = await Promise.all(
    names.map(async (n) => [n, (await stat(join(dir, n))).size] as const),
  )
  return new Set(sizes.filter(([, size]) => size > 0).map(([n]) => n))
}

export const grade = async (input: {
  readonly task: Task
  readonly runner: string
  readonly workDir: string
  readonly calls: readonly CallRecord[]
  readonly wallSeconds: number
  /** A runner's own failure (a script step that went wrong): the task fails with it. */
  readonly failure?: string
}): Promise<TaskResult> => {
  const { task, runner, workDir, calls, wallSeconds, failure } = input
  const recordedInterventions = await countInterventions(workDir)
  const base = { task: task.id, runner, ...tally(calls), wallSeconds }
  const finish = async (
    result: Omit<TaskResult, keyof Scorecard>,
    completion: Completion | null,
  ): Promise<TaskResult> => {
    const full: TaskResult = {
      ...result,
      ...scorecard({ task, completion, outcomes: result.outcomes, calls, recordedInterventions }),
    }
    await writeFile(join(workDir, RESULT_FILE), `${JSON.stringify(full, null, 2)}\n`)
    return full
  }
  const completion = await readCompletion(join(workDir, COMPLETION_FILE))
  if (Result.isFailure(completion))
    return finish({ ...base, ok: false, error: completion.failure, outcomes: [] }, null)
  const snapshot = await readSnapshot(join(workDir, SNAPSHOT_FILE))
  if (Result.isFailure(snapshot))
    return finish({ ...base, ok: false, error: snapshot.failure, outcomes: [] }, completion.success)
  const outcomes = evaluateAll(task.checks, {
    snapshot: snapshot.success,
    completion: completion.success,
    files: await nonEmptyFiles(workDir),
    reference: task.reference ?? {},
    values: task.values ?? [],
  })
  return finish(
    {
      ...base,
      ok: failure === undefined && outcomes.every((o) => o.ok),
      error: failure ?? null,
      outcomes,
    },
    completion.success,
  )
}
