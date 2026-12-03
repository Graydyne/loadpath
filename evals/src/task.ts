import { readFile, readdir } from "node:fs/promises"
import { basename, join } from "node:path"
import { Result, Schema } from "effect"

/*
 * An eval task: a prompt a user might type, the STEP part it is about, and checks on what the
 * agent left behind (the final study) and what it said (its last message). Tasks are JSON files
 * in evals/tasks, decoded here once so the rest of the package works with typed checks.
 */

const Vec3 = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
/** Derived feature names ("hole1", "face.top") or raw face ids ("f5") of the fixture. */
const Features = Schema.Array(Schema.String).check(Schema.isMinLength(1))

const LoadType = Schema.Literals(["force", "pressure", "gravity", "bearing", "remote"])

export const CheckSchema = Schema.Union([
  /** The material library id, e.g. "al-6061-t6". */
  Schema.Struct({ kind: Schema.Literal("material"), id: Schema.String }),
  /** Some active support of this type holds every face of these derived features. */
  Schema.Struct({
    kind: Schema.Literal("support"),
    type: Schema.Literals(["fixed", "sliding", "pinned", "any"]),
    covers: Features,
  }),
  /** No active support or load touches these features (e.g. the hook's back-plate top). */
  Schema.Struct({ kind: Schema.Literal("untouched"), features: Features }),
  /**
   * Active loads of this type (or of any of these types, when several model the same thing, e.g.
   * a hanging weight as a force or a remote load) add up to this magnitude (N, within the
   * relative tolerance) along the direction, all on faces of these features when given.
   */
  Schema.Struct({
    kind: Schema.Literal("load"),
    type: Schema.Union([LoadType, Schema.Array(LoadType).check(Schema.isMinLength(1))]),
    newtons: Schema.Finite,
    tolerance: Schema.Finite,
    direction: Schema.optionalKey(Vec3),
    on: Schema.optionalKey(Features),
  }),
  /** The named set holds exactly the faces of these features, whatever selector made it. */
  Schema.Struct({ kind: Schema.Literal("selection"), name: Schema.String, faces: Features }),
  Schema.Struct({ kind: Schema.Literal("criteria"), targetSafetyFactor: Schema.Finite }),
  /** The study has results that describe the current setup and were not refused. */
  Schema.Struct({ kind: Schema.Literal("ran") }),
  Schema.Struct({ kind: Schema.Literal("verdict"), pass: Schema.Boolean }),
  /** Every setup change was made by an agent (nothing slipped in under another author). */
  Schema.Struct({ kind: Schema.Literal("agentAuthored") }),
  /** The final answer matches each pattern (case-insensitive regular expressions). */
  Schema.Struct({ kind: Schema.Literal("answer"), mentions: Schema.Array(Schema.String) }),
  /** The final answer quotes the quality badge of the last run (green, amber or red). */
  Schema.Struct({ kind: Schema.Literal("quotesQuality") }),
])
export type Check = typeof CheckSchema.Type

export const TaskSchema = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  /** PRD scenario this exercises, e.g. "1". */
  scenario: Schema.String,
  prompt: Schema.String.check(Schema.isMinLength(1)),
  /** STEP file name in examples/, e.g. "l-bracket.step". */
  fixture: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+\.step$/)),
  checks: Schema.Array(CheckSchema).check(Schema.isMinLength(1)),
})
export type Task = typeof TaskSchema.Type

export const TASKS_DIR = join(import.meta.dirname, "..", "tasks")
export const EXAMPLES_DIR = join(import.meta.dirname, "..", "..", "examples")

export const decodeTask = (value: unknown, source: string): Result.Result<Task, string> =>
  Result.mapError(
    Schema.decodeUnknownResult(TaskSchema)(value, { onExcessProperty: "error" }),
    (issue) => `${source}: ${String(issue)}`,
  )

/** Every task in the folder; a malformed file is an error naming the file, never skipped. */
export const loadTasks = async (
  dir: string = TASKS_DIR,
): Promise<Result.Result<readonly Task[], string>> => {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).toSorted()
  const tasks: Task[] = []
  for (const file of files) {
    let json: unknown
    try {
      json = JSON.parse(await readFile(join(dir, file), "utf8"))
    } catch (error) {
      return Result.fail(
        `${file}: not JSON (${error instanceof Error ? error.message : String(error)})`,
      )
    }
    const task = decodeTask(json, file)
    if (Result.isFailure(task)) return Result.fail(task.failure)
    if (`${task.success.id}.json` !== basename(file)) {
      return Result.fail(`${file}: the id "${task.success.id}" must match the file name`)
    }
    tasks.push(task.success)
  }
  return Result.succeed(tasks)
}
