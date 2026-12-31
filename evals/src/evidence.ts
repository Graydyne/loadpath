import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Result, Schema } from "effect"
import { COMPLETION_FILE, CompletionSchema, readCompletion } from "./completion.ts"
import { formatFiles } from "./format.ts"
import { countInterventions } from "./interventions.ts"
import { CALLS_FILE, type CallRecord, CallRecordSchema, SNAPSHOT_FILE } from "./session.ts"
import { EvalSnapshotSchema, readSnapshot } from "./snapshot.ts"
import type { Task } from "./task.ts"

/*
 * What a task was graded from: the agent's completion, the calls it made with their arguments,
 * and the part of the final study the checks read (its setup commands and results). Grading reads
 * only this, and a published agent run keeps it in evals/results/evidence/<runner>.json, so the
 * run can be graded again when a task or an answer key changes, long after its folders are gone.
 * It is public, so it is taken field by field and paths and keys are removed from its text.
 */

/** The folder beside the results that holds each agent run's evidence. */
export const EVIDENCE_DIR = "evidence"

const TaskEvidenceSchema = Schema.Struct({
  task: Schema.String,
  /** Why the task cannot be graded at all (no completion, no study); null when it can. */
  problem: Schema.NullOr(Schema.String),
  completion: Schema.NullOr(CompletionSchema),
  study: Schema.NullOr(EvalSnapshotSchema),
  calls: Schema.Array(CallRecordSchema),
  /** Names of the non-empty files in the task folder. */
  files: Schema.Array(Schema.String),
  wallSeconds: Schema.Finite,
  interventions: Schema.Int,
})
export type TaskEvidence = typeof TaskEvidenceSchema.Type

const RunEvidenceSchema = Schema.Struct({
  runner: Schema.String,
  /** The run it belongs to: the results' own `ranAt`. */
  ranAt: Schema.String,
  tasks: Schema.Array(TaskEvidenceSchema),
})
type RunEvidence = typeof RunEvidenceSchema.Type

/** A path into someone's folders, up to the last name in it. */
const FOLDERS =
  /(?:\/(?:Users|home|root|private|var|tmp|opt|Volumes)|\b[A-Z]:)(?:[\\/][^\\/\s"'`:;,()]+)*[\\/]/g
const SECRETS = /\b(?:[0-9a-f]{40,}|(?:sk|pk|rk)-[\w-]{16,}|gh[pousr]_\w{20,}|AKIA[0-9A-Z]{16})\b/g

/** `value` with every folder path cut to its file name and anything like a key removed. */
export const withoutPrivate = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_key, v: unknown) =>
    typeof v === "string" ? v.replace(FOLDERS, "").replace(SECRETS, "[removed]") : v,
  )

const nonEmptyFiles = async (dir: string): Promise<readonly string[]> => {
  const names = (await readdir(dir)).toSorted()
  const sizes = await Promise.all(names.map(async (n) => (await stat(join(dir, n))).size))
  return names.filter((_, i) => (sizes[i] ?? 0) > 0)
}

/** What a finished task folder holds to grade it from. */
export const collectEvidence = async (input: {
  readonly task: string
  readonly workDir: string
  readonly calls: readonly CallRecord[]
  readonly wallSeconds: number
}): Promise<TaskEvidence> => {
  const { workDir, ...run } = input
  const completion = await readCompletion(join(workDir, COMPLETION_FILE))
  const study = await readSnapshot(join(workDir, SNAPSHOT_FILE))
  return {
    ...run,
    problem: Result.isFailure(completion)
      ? completion.failure
      : Result.isFailure(study)
        ? study.failure
        : null,
    completion: Result.getOrNull(completion),
    study: Result.getOrNull(study),
    files: await nonEmptyFiles(workDir),
    interventions: await countInterventions(workDir),
  }
}

const CallsSchema = Schema.Array(CallRecordSchema)
const WallSchema = Schema.fromJsonString(Schema.Struct({ wallSeconds: Schema.Finite }))

const readText = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null
    throw error
  }
}

/** The evidence of every one of these tasks that has a folder in `outDir`, from a finished run. */
export const evidenceIn = async (
  tasks: readonly Task[],
  outDir: string,
): Promise<Result.Result<readonly TaskEvidence[], string>> => {
  const names = new Set(await readdir(outDir))
  const all: TaskEvidence[] = []
  for (const { id } of tasks.filter((t) => names.has(t.id))) {
    const workDir = join(outDir, id)
    const lines = ((await readText(join(workDir, CALLS_FILE))) ?? "")
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l): unknown => JSON.parse(l))
    const calls = Schema.decodeUnknownResult(CallsSchema)(lines)
    if (Result.isFailure(calls))
      return Result.fail(`${workDir}/${CALLS_FILE}: ${String(calls.failure)}`)
    const wall = Schema.decodeResult(WallSchema)(
      (await readText(join(workDir, "result.json"))) ?? "{}",
    )
    if (Result.isFailure(wall))
      return Result.fail(`${id}: no result.json from the run to take its time from`)
    all.push(
      await collectEvidence({
        task: id,
        workDir,
        calls: calls.success,
        wallSeconds: wall.success.wallSeconds,
      }),
    )
  }
  return Result.succeed(all)
}

const fileOf = (runner: string, resultsDir: string) =>
  join(resultsDir, EVIDENCE_DIR, `${runner}.json`)

/** Keep a run's evidence beside its results, with nothing private in it. */
export const keepEvidence = async (run: RunEvidence, resultsDir: string): Promise<void> => {
  const file = fileOf(run.runner, resultsDir)
  await mkdir(join(resultsDir, EVIDENCE_DIR), { recursive: true })
  await writeFile(file, `${JSON.stringify(withoutPrivate(run), null, 2)}\n`)
  await formatFiles([file])
}

export const readEvidence = async (
  runner: string,
  resultsDir: string,
): Promise<Result.Result<RunEvidence, string>> => {
  const text = await readText(fileOf(runner, resultsDir))
  if (text === null) return Result.fail(`no ${EVIDENCE_DIR}/${runner}.json`)
  return Result.mapError(
    Schema.decodeUnknownResult(RunEvidenceSchema)(JSON.parse(text)),
    (issue) => `${EVIDENCE_DIR}/${runner}.json: ${String(issue)}`,
  )
}
