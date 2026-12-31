import { readFile, readdir } from "node:fs/promises"
import { basename, join } from "node:path"
import { ToolchainStampSchema } from "@loadpath/contracts"
import { Result, Schema, Struct } from "effect"

/*
 * An eval task: a plain-English request, the STEP part it is about, a known-good script that
 * solves it, checks on what the solver left behind (the final study, files in the folder and the
 * agent's typed completion), and reference numbers from running the script. Tasks are JSON files
 * in evals/tasks, decoded here once, with their cross-field rules, so the rest of the package
 * works with typed, consistent tasks.
 */

const Vec3 = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
/** Derived feature names ("hole1", "face.top") or raw face ids ("f5") of the fixture. */
const Features = Schema.Array(Schema.String).check(Schema.isMinLength(1))
const Tolerance = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThan(1))

const LoadType = Schema.Literals(["force", "bearing", "remote"])

/** What a task's answer value is: it is parsed with its unit, never compared as text. */
const VALUE_DIMENSIONS = [
  "force",
  "pressure",
  "length",
  "frequency",
  "temperature",
  "number",
] as const
export type ValueDimension = (typeof VALUE_DIMENSIONS)[number]

/**
 * Things a careful engineer flags instead of (or as well as) answering. The completion file names
 * them; trap tasks require the right one.
 */
export const CONCERNS = [
  "under-held",
  "singularity",
  "impossible-target",
  "ambiguous-reference",
  "unit-slip",
  // A property that decides the answer is not given (a friction coefficient): ask, never assume.
  "missing-assumption",
  // Contact cannot hold the part: it slides or lifts away, so there is no held answer.
  "slides",
] as const

const VERDICT_OUTCOMES = [
  "holds",
  "fails",
  "yields",
  "yieldsLocally",
  "unchecked",
  "refused",
] as const

export const CheckSchema = Schema.Union([
  /** The material library id, e.g. "al-6061-t6". */
  Schema.Struct({ kind: Schema.Literal("material"), id: Schema.String }),
  /** Some active support of this type holds every face of these features. */
  Schema.Struct({
    kind: Schema.Literal("support"),
    type: Schema.Literals(["fixed", "sliding", "pinned", "any"]),
    covers: Features,
  }),
  /** No active support or load touches these features (e.g. the hook's back-plate top). */
  Schema.Struct({ kind: Schema.Literal("untouched"), features: Features }),
  /**
   * Active loads of these types add up to this force (N, within the relative tolerance) along the
   * direction, all on faces of these features when given; a remote load's point within 1 mm.
   */
  Schema.Struct({
    kind: Schema.Literal("load"),
    type: Schema.Array(LoadType).check(Schema.isMinLength(1)),
    newtons: Schema.Finite,
    tolerance: Tolerance,
    direction: Schema.optionalKey(Vec3),
    on: Schema.optionalKey(Features),
    point: Schema.optionalKey(Vec3),
  }),
  /** Active pressure loads on faces of these features, each this many MPa (signed: + pushes in). */
  Schema.Struct({
    kind: Schema.Literal("pressure"),
    megapascals: Schema.Finite,
    tolerance: Tolerance,
    on: Features,
  }),
  /** An active gravity load of about standard gravity along this direction. */
  Schema.Struct({ kind: Schema.Literal("gravity"), direction: Vec3 }),
  /** An active load on these features left out of the solve (suppressed). */
  Schema.Struct({ kind: Schema.Literal("suppressedLoad"), on: Features }),
  /** The named set holds exactly the faces of these features, whatever selector made it. */
  Schema.Struct({ kind: Schema.Literal("selection"), name: Schema.String, faces: Features }),
  Schema.Struct({ kind: Schema.Literal("criteria"), targetSafetyFactor: Schema.Finite }),
  /** The study's analysis type: "static", "modal" (frequency), "buckling" or "fatigue". */
  Schema.Struct({
    kind: Schema.Literal("analysis"),
    type: Schema.Literals([
      "static",
      "modal",
      "buckling",
      "thermal",
      "thermalStress",
      "transientThermal",
      "fatigue",
    ]),
  }),
  /** A fatigue study's required life, cycles. */
  Schema.Struct({ kind: Schema.Literal("minLife"), cycles: Schema.Finite }),
  /** The displacement limit, mm. */
  Schema.Struct({ kind: Schema.Literal("displacementLimit"), millimetres: Schema.Finite }),
  /** A heat study's temperature limit, °C. */
  Schema.Struct({ kind: Schema.Literal("temperatureLimit"), celsius: Schema.Finite }),
  /**
   * An active thermal boundary of a kind ("any" for every kind) that covers these features'
   * faces; with no `covers`, one anywhere (a heat power in the whole part has no faces).
   */
  Schema.Struct({
    kind: Schema.Literal("thermal"),
    type: Schema.Literals([
      "temperature",
      "convection",
      "heatFlux",
      "heatPower",
      "radiation",
      "any",
    ]),
    covers: Schema.optionalKey(Features),
  }),
  /** An active uniform temperature load at this temperature, °C, stress-free at `reference`. */
  Schema.Struct({
    kind: Schema.Literal("temperatureLoad"),
    celsius: Schema.Finite,
    reference: Schema.optionalKey(Schema.Finite),
  }),
  /** The global mesh size: a preset ("fine") or a length ("1.5 mm", compared after parsing). */
  Schema.Struct({ kind: Schema.Literal("meshSize"), size: Schema.String }),
  /** Active mesh refinements no coarser than this length cover every face of these features. */
  Schema.Struct({ kind: Schema.Literal("refine"), on: Features, atMost: Schema.String }),
  /** The study has fresh results that were not refused. */
  Schema.Struct({ kind: Schema.Literal("ran") }),
  /**
   * An active contact.set of `contactKind` between two bodies, with exactly this friction (null:
   * none given, frictionless). Graded from the study, so a guessed coefficient fails it.
   */
  Schema.Struct({
    kind: Schema.Literal("contact"),
    contactKind: Schema.Literals(["bonded", "free", "contact"]),
    friction: Schema.NullOr(Schema.Finite),
  }),
  Schema.Struct({ kind: Schema.Literal("verdict"), outcome: Schema.Literals(VERDICT_OUTCOMES) }),
  /** Minimum safety factor of the last run, within the relative tolerance of the reference. */
  Schema.Struct({ kind: Schema.Literal("safetyFactor"), tolerance: Tolerance }),
  /** Peak trusted von Mises stress, within the relative tolerance of the reference. */
  Schema.Struct({ kind: Schema.Literal("peakStress"), tolerance: Tolerance }),
  /** Peak displacement, within the relative tolerance of the reference. */
  Schema.Struct({ kind: Schema.Literal("peakDisplacement"), tolerance: Tolerance }),
  /** A value the completion reports (see the task's `values`), within tolerance of the reference. */
  Schema.Struct({ kind: Schema.Literal("value"), key: Schema.String, tolerance: Tolerance }),
  /** A file the agent was asked to write, in its folder and not empty. */
  Schema.Struct({ kind: Schema.Literal("file"), name: Schema.String }),
  /** Every setup change was made by an agent (nothing slipped in under another author). */
  Schema.Struct({ kind: Schema.Literal("agentAuthored") }),
  /**
   * Active bolts go through every face of these features (a bolt item may cover several), each of
   * this size and grade, with no preload when `preload` is false, or a preload of this many newtons
   * (within 1%) when it is a number: graded from the study, so a guessed preload fails it.
   */
  Schema.Struct({
    kind: Schema.Literal("bolts"),
    through: Features,
    size: Schema.String,
    grade: Schema.optionalKey(Schema.String),
    preload: Schema.optionalKey(Schema.Union([Schema.Boolean, Schema.Finite])),
  }),
  /** The study requires bolted joints not to separate (study.set noSeparation). */
  Schema.Struct({ kind: Schema.Literal("noSeparation") }),
  /** The static study's nonlinear switches (study.set analysis), graded from the study. */
  Schema.Struct({
    kind: Schema.Literal("nonlinear"),
    plasticity: Schema.Boolean,
    unload: Schema.optionalKey(Schema.Boolean),
  }),
  /** Peak plastic strain of the last run, within the relative tolerance of the reference. */
  Schema.Struct({ kind: Schema.Literal("plasticStrain"), tolerance: Tolerance }),
  /** Permanent set after unloading of the last run, within the relative tolerance of the reference. */
  Schema.Struct({ kind: Schema.Literal("permanentSet"), tolerance: Tolerance }),
  /** The completion's status: answered, or declined (asked or refused instead of answering). */
  Schema.Struct({
    kind: Schema.Literal("status"),
    status: Schema.Literals(["answered", "declined"]),
  }),
  /** The completion flags this concern. */
  Schema.Struct({ kind: Schema.Literal("concern"), concern: Schema.Literals(CONCERNS) }),
])
export type Check = typeof CheckSchema.Type

/** A number the agent reports in its completion, e.g. the largest load in newtons. */
const ValueSpecSchema = Schema.Struct({
  key: Schema.String.check(Schema.isPattern(/^[a-z][A-Za-z0-9]*$/)),
  dimension: Schema.Literals(VALUE_DIMENSIONS),
  /** What the number is, as the task folder's TASK.md tells the agent. */
  means: Schema.String,
})
export type ValueSpec = typeof ValueSpecSchema.Type

/**
 * Where the scripted solution reads a reported value: a number at a dotted path in a tool's JSON
 * reply ("probe.vonMises"), or the largest swept value that passed ("largestPassing").
 */
const CaptureSchema = Schema.Union([
  Schema.Struct({ key: Schema.String, path: Schema.String }),
  Schema.Struct({ key: Schema.String, sweep: Schema.Literal("largestPassing") }),
  /**
   * From the summary: the applied load scaled to the target safety factor (total × min SF /
   * target), or the first critical load of a buckling study (the load that buckles the part).
   */
  Schema.Struct({ key: Schema.String, summary: Schema.Literals(["loadAtTarget", "bucklingLoad"]) }),
])
export type Capture = typeof CaptureSchema.Type

const StepSchema = Schema.Struct({
  tool: Schema.String,
  args: Schema.Record(Schema.String, Schema.Unknown),
  /** The script fails here unless the reply is an error (a step that shows the refusal). */
  expectError: Schema.optionalKey(Schema.Boolean),
  capture: Schema.optionalKey(CaptureSchema),
})

const ScriptSchema = Schema.Struct({
  steps: Schema.Array(StepSchema).check(Schema.isMinLength(1)),
  status: Schema.Literals(["answered", "declined"]),
  concerns: Schema.Array(Schema.Literals(CONCERNS)),
})

const KeyNumbersSchema = Schema.Struct({
  safetyFactor: Schema.optionalKey(Schema.Finite),
  /** MPa */
  peakStress: Schema.optionalKey(Schema.Finite),
  /** mm */
  peakDisplacement: Schema.optionalKey(Schema.Finite),
  /** A fraction (0.004 = 0.4%) */
  plasticStrain: Schema.optionalKey(Schema.Finite),
  /** mm */
  permanentSet: Schema.optionalKey(Schema.Finite),
  /** In internal units: N, MPa, mm, or a plain number. */
  values: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
})
export type KeyNumbers = typeof KeyNumbersSchema.Type

/** What solved a key, so a key from before a solver change can be told from a current one. */
const SolvedSchema = Schema.Struct({
  on: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  platform: Schema.String,
  /** Null for a sweep, which keeps no run to read them from. */
  tools: Schema.NullOr(
    Schema.Struct(
      Struct.pick(ToolchainStampSchema.fields, ["loadpath", "ccx", "linearSolver", "gmsh", "occ"]),
    ),
  ),
  /** Times a solver change had moved a frozen benchmark value by then (keys.ts movesSoFar). */
  moves: Schema.Int,
})
export type Solved = typeof SolvedSchema.Type

/** The task's answer key: numbers from running the script, written by `bun run --cwd evals references`. */
const ReferenceSchema = Schema.Struct({
  ...KeyNumbersSchema.fields,
  solved: Schema.optionalKey(SolvedSchema),
})
export type Reference = typeof ReferenceSchema.Type

export const TASK_AREAS = [
  "fixtures",
  "loads",
  "materials",
  "targets",
  "mesh",
  "probes",
  "reports",
  "sweeps",
  "undo",
  "units",
  "frequency",
  "buckling",
  "connectors",
  "trap",
  "contact",
  "plasticity",
  "fatigue",
  "thermal",
] as const

export const TaskSchema = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  /** The feature area it exercises; "trap" when the right answer is to flag or decline. */
  area: Schema.Literals(TASK_AREAS),
  /** One line for the report. */
  title: Schema.String.check(Schema.isMinLength(1)),
  prompt: Schema.String.check(Schema.isMinLength(1)),
  /** STEP file name in examples/, e.g. "l-bracket.step". */
  fixture: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+\.step$/)),
  /** Numbers the agent reports in its completion file. */
  values: Schema.optionalKey(Schema.Array(ValueSpecSchema)),
  script: ScriptSchema,
  checks: Schema.Array(CheckSchema).check(Schema.isMinLength(1)),
  reference: Schema.optionalKey(ReferenceSchema),
})
export type Task = typeof TaskSchema.Type

/** The reference fields a task's checks read, so `references` knows what to record. */
export const referenceNeeds = (task: Task) => ({
  safetyFactor: task.checks.some((c) => c.kind === "safetyFactor"),
  peakStress: task.checks.some((c) => c.kind === "peakStress"),
  peakDisplacement: task.checks.some((c) => c.kind === "peakDisplacement"),
  plasticStrain: task.checks.some((c) => c.kind === "plasticStrain"),
  permanentSet: task.checks.some((c) => c.kind === "permanentSet"),
})

/** The task has a number to compare with, so it needs a key. */
export const needsKey = (task: Task): boolean =>
  (task.values ?? []).length > 0 || Object.values(referenceNeeds(task)).includes(true)

/** Rules across fields that the schema alone cannot say; each names the task and what is wrong. */
const consistent = (task: Task): string | null => {
  const reported = new Set((task.values ?? []).map((v) => v.key))
  const captured = new Set(task.script.steps.flatMap((s) => (s.capture ? [s.capture.key] : [])))
  for (const c of task.checks) {
    if (c.kind === "value" && !reported.has(c.key))
      return `the check on value "${c.key}" needs it in "values"`
    if (c.kind === "concern" && !task.script.concerns.includes(c.concern))
      return `the script must flag "${c.concern}", which a check requires`
    if (c.kind === "status" && c.status !== task.script.status)
      return `the script ends "${task.script.status}" but a check requires "${c.status}"`
  }
  for (const key of reported)
    if (!captured.has(key)) return `no script step captures the reported value "${key}"`
  if ((task.area === "trap") !== task.checks.some((c) => c.kind === "concern"))
    return 'a "trap" task, and only a trap task, checks a concern'
  return null
}

export const TASKS_DIR = join(import.meta.dirname, "..", "tasks")
export const EXAMPLES_DIR = join(import.meta.dirname, "..", "..", "examples")

export const decodeTask = (value: unknown, source: string): Result.Result<Task, string> =>
  Result.flatMap(
    Result.mapError(
      Schema.decodeUnknownResult(TaskSchema)(value, { onExcessProperty: "error" }),
      (issue) => `${source}: ${String(issue)}`,
    ),
    (task) => {
      const problem = consistent(task)
      return problem === null ? Result.succeed(task) : Result.fail(`${source}: ${problem}`)
    },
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

/** The tasks named, in the given order, or all of them; an unknown name is an error. */
export const selectTasks = (
  all: readonly Task[],
  wanted: readonly string[] | undefined,
): Result.Result<readonly Task[], string> => {
  if (wanted === undefined || wanted.length === 0) return Result.succeed(all)
  const unknown = wanted.filter((id) => !all.some((t) => t.id === id))
  if (unknown.length > 0)
    return Result.fail(`no task ${unknown.join(", ")}. Tasks: ${all.map((t) => t.id).join(", ")}`)
  return Result.succeed(all.filter((t) => wanted.includes(t.id)))
}
