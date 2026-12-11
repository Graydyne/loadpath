import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isRecord } from "@loadpath/contracts"
import { Result } from "effect"
import { formatFiles } from "./format.ts"
import type { TaskResult } from "./grade.ts"
import { readSnapshot } from "./snapshot.ts"
import { SNAPSHOT_FILE } from "./session.ts"
import { runScripted } from "./scripted.ts"
import { type Reference, type Task, TASKS_DIR, referenceNeeds } from "./task.ts"

/*
 * Reference numbers: what Loadpath gives for each task's scripted solution, stored in the task
 * file so an agent's run is compared with a solve of the same request. Regenerate them all with
 * `bun run --cwd evals references` after a solver or mesher change.
 */

export const makeReference = async (
  task: Task,
  outDir: string,
): Promise<Result.Result<Reference, string>> => {
  const { result, captured } = await runScripted({ ...task, reference: {} }, outDir)
  // Only the reference checks may fail here: they have nothing to compare with yet.
  const broken = result.outcomes.filter(
    (o) =>
      !o.ok &&
      ![
        "safetyFactor",
        "peakStress",
        "peakDisplacement",
        "plasticStrain",
        "permanentSet",
        "value",
      ].includes(o.check.kind),
  )
  if (result.error !== null || broken.length > 0)
    return Result.fail(`${task.id}: the script does not solve the task: ${failures(result)}`)
  const snap = await readSnapshot(join(outDir, task.id, SNAPSHOT_FILE))
  if (Result.isFailure(snap)) return Result.fail(`${task.id}: ${snap.failure}`)
  const peaks = snap.success.results?.summary.peaks
  const nonlinear = snap.success.results?.summary.nonlinear
  const needs = referenceNeeds(task)
  const reference: Record<string, unknown> = {}
  const take = (key: keyof typeof needs, value: number | null | undefined) => {
    if (!needs[key]) return null
    if (value === null || value === undefined) return `${task.id}: the run has no ${key}`
    reference[key] = Number(value.toPrecision(4))
    return null
  }
  const missing = [
    take("safetyFactor", peaks?.safetyFactor.min),
    take("peakStress", peaks?.vonMises.value),
    take("peakDisplacement", peaks?.displacement.value),
    take(
      "plasticStrain",
      nonlinear?.plasticStrain?.peak?.value ?? (nonlinear?.plasticStrain === null ? undefined : 0),
    ),
    take("permanentSet", nonlinear?.unloaded?.permanentSet.value),
  ].filter((m) => m !== null)
  if (missing.length > 0) return Result.fail(missing.join("; "))
  if (Object.keys(captured).length > 0)
    reference["values"] = Object.fromEntries(
      Object.entries(captured).map(([k, v]) => [k, Number(v.toPrecision(4))]),
    )
  return Result.succeed(reference as Reference)
}

const failures = (r: TaskResult) =>
  [r.error ?? "", ...r.outcomes.filter((o) => !o.ok).map((o) => `${o.check.kind}: ${o.detail}`)]
    .filter((s) => s !== "")
    .join("; ")

/** Write each task's reference into its file, then format the files as the repo does. */
export const storeReferences = async (
  references: ReadonlyMap<string, Reference>,
): Promise<void> => {
  const files: string[] = []
  for (const [id, reference] of references) {
    const file = join(TASKS_DIR, `${id}.json`)
    const json: unknown = JSON.parse(await readFile(file, "utf8"))
    if (!isRecord(json)) throw new Error(`${file} does not hold a task`)
    await writeFile(file, `${JSON.stringify({ ...json, reference }, null, 2)}\n`)
    files.push(file)
  }
  await formatFiles(files)
}
