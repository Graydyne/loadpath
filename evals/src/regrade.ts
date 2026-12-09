import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Result, Schema } from "effect"
import { type TaskResult, grade } from "./grade.ts"
import { CALLS_FILE, type CallRecord } from "./session.ts"
import type { Task } from "./task.ts"

/*
 * Grading a finished run again from its record (calls.jsonl, final-study.json, done.json and the
 * files in each task folder) with the current tasks, so a fix to a task's checks applies to a run
 * already made without running the agent again.
 */

const CallsSchema = Schema.Array(
  Schema.Struct({
    tool: Schema.String,
    isError: Schema.Boolean,
    ms: Schema.Finite,
    checkErrors: Schema.NullOr(Schema.Finite),
  }),
)
const WallSchema = Schema.fromJsonString(Schema.Struct({ wallSeconds: Schema.Finite }))

const readCalls = async (
  workDir: string,
): Promise<Result.Result<readonly CallRecord[], string>> => {
  let text: string
  try {
    text = await readFile(join(workDir, CALLS_FILE), "utf8")
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return Result.succeed([])
    throw error
  }
  const lines = text
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l): unknown => JSON.parse(l))
  return Result.mapError(
    Schema.decodeUnknownResult(CallsSchema)(lines),
    (issue) => `${workDir}/${CALLS_FILE}: ${String(issue)}`,
  )
}

export const regrade = async (
  tasks: readonly Task[],
  outDir: string,
  runner: string,
): Promise<Result.Result<readonly TaskResult[], string>> => {
  const results: TaskResult[] = []
  for (const task of tasks) {
    const workDir = join(outDir, task.id)
    const calls = await readCalls(workDir)
    if (Result.isFailure(calls)) return Result.fail(calls.failure)
    const previous = Schema.decodeResult(WallSchema)(
      await readFile(join(workDir, "result.json"), "utf8").catch(() => "{}"),
    )
    if (Result.isFailure(previous))
      return Result.fail(`${task.id}: no result.json from the run to take its time from`)
    results.push(
      await grade({
        task,
        runner,
        workDir,
        calls: calls.success,
        wallSeconds: previous.success.wallSeconds,
      }),
    )
  }
  return Result.succeed(results)
}
