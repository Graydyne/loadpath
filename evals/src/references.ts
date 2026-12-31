import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isRecord } from "@loadpath/contracts"
import { Result } from "effect"
import { formatFiles } from "./format.ts"
import type { TaskResult } from "./grade.ts"
import { flatKey, keyNumbers, solvedBy } from "./keys.ts"
import { readSnapshot } from "./snapshot.ts"
import { SNAPSHOT_FILE } from "./session.ts"
import { runScripted } from "./scripted.ts"
import { type Reference, type Task, TASKS_DIR } from "./task.ts"

/*
 * Reference numbers: what Loadpath gives for each task's scripted solution, stored in the task
 * file so an agent's run is compared with a solve of the same request, with the tools that solved
 * it. Regenerate them all with `bun run --cwd evals references` after a solver or mesher change;
 * keys.ts says what notices when nobody has.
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
  const numbers = keyNumbers(task, snap.success, captured)
  if (Result.isFailure(numbers)) return Result.fail(numbers.failure)
  const { values, ...rest } = numbers.success
  return Result.succeed({
    ...rounded(rest),
    ...(values === undefined ? {} : { values: rounded(values) }),
    solved: await solvedBy(snap.success, new Date().toISOString().slice(0, 10)),
  })
}

/** Four significant digits: far finer than KEY_BAND, and short enough to read. */
const rounded = (numbers: Readonly<Record<string, number>>): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(numbers).map(([k, v]) => [k, Number(v.toPrecision(4))]))

/** How a task's key changed, one line per number: "safetyFactor 4.733 → 4.44 (-6.2 %)". */
export const keyChanges = (before: Reference, after: Reference): readonly string[] => {
  const was = flatKey(before)
  return Object.entries(flatKey(after)).map(([name, now]) => {
    const old = was[name]
    if (old === undefined) return `${name} ${now} (new)`
    if (old === now) return `${name} ${now} (unchanged)`
    const percent = (100 * (now - old)) / Math.abs(old)
    return `${name} ${old} → ${now} (${percent > 0 ? "+" : ""}${percent.toFixed(2)} %)`
  })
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
