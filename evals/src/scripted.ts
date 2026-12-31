import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parseForceOrMass } from "@loadpath/contracts"
import { Result } from "effect"
import { COMPLETION_FILE, type Completion } from "./completion.ts"
import { type TaskResult, grade } from "./grade.ts"
import { keyNumbers, staleKeys } from "./keys.ts"
import { SNAPSHOT_FILE, openSession, prepareFolder } from "./session.ts"
import { readSnapshot } from "./snapshot.ts"
import { type Capture, type Task, type ValueDimension, needsKey } from "./task.ts"

/*
 * The scripted runner: replays a task's known-good tool calls through the same session and
 * grader an agent gets, then writes the completion the script declares, with each reported value
 * read from a tool reply. It proves every task is passable and its checks are right, and fails a
 * task whose answer key is no longer what the solver gives (keys.ts). It takes about 15 minutes,
 * so it is run by hand (`eval scripted`, `report`), not by `bun run test` or CI.
 */

export const SCRIPTED = "scripted"

const UNITS: Readonly<Record<ValueDimension, string>> = {
  force: "N",
  pressure: "MPa",
  length: "mm",
  frequency: "Hz",
  temperature: "°C",
  number: "",
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/** A dotted path into a reply; a number steps into an array ("list.rows.5.4"). */
const at = (value: unknown, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>(
      (v, key) =>
        Array.isArray(v) && /^\d+$/.test(key) ? v[Number(key)] : isRecord(v) ? v[key] : undefined,
      value,
    )

const finite = (v: unknown, what: string): Result.Result<number, string> =>
  typeof v === "number" && Number.isFinite(v)
    ? Result.succeed(v)
    : Result.fail(`${what} is not a number`)

/** A captured value in internal units, from a tool's JSON reply. */
export const captureValue = (capture: Capture, reply: unknown): Result.Result<number, string> => {
  if ("path" in capture) return finite(at(reply, capture.path), `"${capture.path}" in the reply`)
  if ("sweep" in capture) {
    const rows = at(reply, "rows")
    if (!Array.isArray(rows)) return Result.fail("the reply has no sweep rows")
    const passing = rows.flatMap((r) => {
      if (at(r, "metrics.pass") !== true) return []
      const v = at(r, "value")
      const n = typeof v === "string" ? parseForceOrMass(v) : null
      return n !== null && Result.isSuccess(n) ? [n.success.value as number] : []
    })
    return passing.length === 0
      ? Result.fail("no swept value passed")
      : Result.succeed(Math.max(...passing))
  }
  if (capture.summary === "bucklingLoad") {
    const critical = at(reply, "criticalLoads.0.value")
    const load = typeof critical === "string" ? parseForceOrMass(critical) : null
    return load !== null && Result.isSuccess(load)
      ? Result.succeed(load.success.value as number)
      : Result.fail("the reply has no critical load")
  }
  const applied = at(reply, "appliedTotal")
  const sf = finite(at(reply, "peaks.safetyFactor.min"), "the minimum safety factor")
  const target = finite(at(reply, "peaks.safetyFactor.target"), "the target safety factor")
  if (!Array.isArray(applied)) return Result.fail("the reply has no applied total")
  return Result.flatMap(sf, (s) =>
    Result.map(target, (t) => (Math.hypot(...applied.map(Number)) * s) / t),
  )
}

export interface ScriptedRun {
  readonly result: TaskResult
  /** Reported values in internal units, as the references record them. */
  readonly captured: Readonly<Record<string, number>>
}

/** What the task's key says that this run no longer gives; nothing for a task without a key. */
const staleIn = async (
  task: Task,
  workDir: string,
  captured: Readonly<Record<string, number>>,
): Promise<readonly string[]> => {
  if (task.reference === undefined || !needsKey(task)) return []
  const snapshot = await readSnapshot(join(workDir, SNAPSHOT_FILE))
  const now = Result.flatMap(snapshot, (s) => keyNumbers(task, s, captured))
  return Result.isFailure(now) ? [now.failure] : staleKeys(task.reference, now.success)
}

export const runScripted = async (task: Task, outDir: string): Promise<ScriptedRun> => {
  const workDir = join(outDir, task.id)
  await prepareFolder(task, workDir)
  const session = await openSession(workDir, { agentName: "Scripted solution", waitSeconds: 600 })
  const started = Date.now()
  const captured: Record<string, number> = {}
  const problems: string[] = []
  for (const [i, step] of task.script.steps.entries()) {
    const reply = await session.call(step.tool, step.args)
    const expected = step.expectError === true
    if (reply.isError !== expected) {
      problems.push(
        `step ${i + 1} (${step.tool}) ${expected ? "should have failed" : "failed"}: ${reply.text.slice(0, 400)}`,
      )
      break
    }
    if (step.capture !== undefined) {
      let json: unknown
      try {
        json = JSON.parse(reply.text)
      } catch {
        json = undefined
      }
      const value = captureValue(step.capture, json)
      if (Result.isFailure(value)) {
        problems.push(
          `step ${i + 1} (${step.tool}): cannot capture ${step.capture.key}: ${value.failure}`,
        )
        break
      }
      captured[step.capture.key] = value.success
    }
  }
  await session.close()
  const values = Object.fromEntries(
    (task.values ?? []).flatMap((spec) => {
      const v = captured[spec.key]
      return v === undefined ? [] : [[spec.key, `${v} ${UNITS[spec.dimension]}`.trim()]]
    }),
  )
  const completion: Completion = {
    status: task.script.status,
    concerns: task.script.concerns,
    values,
    answer: "Scripted solution.",
  }
  await writeFile(join(workDir, COMPLETION_FILE), `${JSON.stringify(completion, null, 2)}\n`)
  const wrong = problems.length > 0 ? problems : await staleIn(task, workDir, captured)
  const result = await grade({
    task,
    runner: SCRIPTED,
    workDir,
    calls: session.calls,
    wallSeconds: Math.round((Date.now() - started) / 100) / 10,
    ...(wrong.length === 0 ? {} : { failure: wrong.join("; ") }),
  })
  return { result, captured }
}
