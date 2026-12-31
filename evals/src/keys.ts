import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { currentOs } from "@loadpath/tools"
import { Result, Schema, Struct } from "effect"
import type { EvalSnapshot } from "./snapshot.ts"
import { type KeyNumbers, type Solved, type Task, referenceNeeds } from "./task.ts"

/*
 * A task's answer key against the solver as it is now. Agents are graded against the key within
 * the task's own tolerance (2 to 25 %), which is room for a different but sound setup; the key
 * itself must be what the scripted solution gives, so a scripted run holds it to KEY_BAND. Each
 * key also records what solved it, and test/keys.test.ts fails on every `bun run test` once a
 * solver change has moved a frozen benchmark value since.
 */

/** How far a key may sit from the scripted solution: the sample pins' cross-platform 1 %. */
export const KEY_BAND = 0.01

const FROZEN_FILE = join(import.meta.dirname, "..", "..", "benchmarks", "frozen.json")

const FrozenHistorySchema = Schema.Struct({
  history: Schema.Array(
    Schema.Struct({
      changes: Schema.Array(Schema.Struct({ from: Schema.NullOr(Schema.Finite) })),
    }),
  ),
})

/**
 * How many times a solver change has moved a frozen benchmark value (benchmarks/frozen.json's
 * history; freezing a new case moves nothing).
 */
export const movesSoFar = async (): Promise<number> =>
  Schema.decodeUnknownSync(FrozenHistorySchema)(
    JSON.parse(await readFile(FROZEN_FILE, "utf8")),
  ).history.filter((h) => h.changes.some((c) => c.from !== null)).length

/** What the task's checks compare with a key, read from a finished run. */
export const keyNumbers = (
  task: Task,
  snapshot: EvalSnapshot,
  captured: Readonly<Record<string, number>>,
): Result.Result<KeyNumbers, string> => {
  const summary = snapshot.results?.summary
  const nonlinear = summary?.nonlinear
  const read = {
    safetyFactor: summary?.peaks?.safetyFactor.min,
    peakStress: summary?.peaks?.vonMises.value,
    peakDisplacement: summary?.peaks?.displacement.value,
    plasticStrain:
      nonlinear?.plasticStrain?.peak?.value ?? (nonlinear?.plasticStrain === null ? undefined : 0),
    permanentSet: nonlinear?.unloaded?.permanentSet.value,
  }
  const numbers: Record<string, number> = {}
  for (const [key, needed] of Object.entries(referenceNeeds(task))) {
    if (!needed) continue
    const value = Object.entries(read).find(([k]) => k === key)?.[1]
    if (value === null || value === undefined)
      return Result.fail(`${task.id}: the run has no ${key}`)
    numbers[key] = value
  }
  return Result.succeed({
    ...numbers,
    ...(Object.keys(captured).length > 0 ? { values: captured } : {}),
  })
}

/** A key's numbers by name, the reported values among them. */
export const flatKey = (key: KeyNumbers): Readonly<Record<string, number>> => {
  const { safetyFactor, peakStress, peakDisplacement, plasticStrain, permanentSet, values } = key
  const numbers = { safetyFactor, peakStress, peakDisplacement, plasticStrain, permanentSet }
  return Object.fromEntries(
    Object.entries({ ...numbers, ...values }).flatMap(([k, v]) =>
      v === undefined ? [] : [[k, v]],
    ),
  )
}

/** Each number of the key that the scripted solution no longer gives, in words. */
export const staleKeys = (key: KeyNumbers, now: KeyNumbers): readonly string[] => {
  const current = flatKey(now)
  return Object.entries(flatKey(key)).flatMap(([name, was]) => {
    const is = current[name]
    if (is !== undefined && Math.abs(is - was) <= KEY_BAND * Math.abs(was)) return []
    const gives = is === undefined ? "nothing" : `${Number(is.toPrecision(4))}`
    return [
      `the key ${name} ${was} is stale, the solver now gives ${gives}: run bun run --cwd evals references`,
    ]
  })
}

/** What solved a key, read from the run that made it. */
export const solvedBy = async (snapshot: EvalSnapshot, day: string): Promise<Solved> => {
  const stamp = snapshot.results?.summary.run?.toolchain
  return {
    on: day,
    platform: `${currentOs().name}-${process.arch}`,
    tools:
      stamp === undefined
        ? null
        : Struct.pick(stamp, ["loadpath", "ccx", "linearSolver", "gmsh", "occ"]),
    moves: await movesSoFar(),
  }
}
