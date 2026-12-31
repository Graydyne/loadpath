import { Result } from "effect"
import { type TaskEvidence, evidenceIn } from "./evidence.ts"
import { type TaskResult, gradeEvidence } from "./grade.ts"
import type { Task } from "./task.ts"

/*
 * Grading a finished run again with the current tasks, from the evidence it kept or from its task
 * folders, so a fix to a task's checks or answer key applies to a run already made without running
 * the agent again.
 */

export const regradeEvidence = (
  tasks: readonly Task[],
  evidence: readonly TaskEvidence[],
  runner: string,
): readonly TaskResult[] =>
  tasks.flatMap((task) =>
    evidence.filter((e) => e.task === task.id).map((e) => gradeEvidence(task, runner, e)),
  )

export const regrade = async (
  tasks: readonly Task[],
  outDir: string,
  runner: string,
): Promise<Result.Result<readonly TaskResult[], string>> =>
  Result.map(await evidenceIn(tasks, outDir), (evidence) =>
    regradeEvidence(tasks, evidence, runner),
  )
