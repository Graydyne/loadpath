import { Schema } from "effect"

/*
 * A job's progress has one meaning everywhere: the stage, how far into that stage (a fraction),
 * and how far through the whole job (a fraction), made by one function, `progressOf`. Producers
 * (the solver pipeline, the demo solver) report only a stage and the fraction within it; a sweep
 * places each variant's progress inside the whole sweep. Every surface shows `overall`.
 */

export const RUN_STAGES = ["meshing", "solving", "checking-singularities", "post"] as const
export type RunStage = (typeof RUN_STAGES)[number]

/** A fraction from 0 to 1. Decoded at the edge; made inside only by `progressOf`. */
export const FractionSchema = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1 }),
).pipe(Schema.brand("Fraction"))
export type Fraction = typeof FractionSchema.Type

/**
 * What a solve's first step does before the loads (assemblies specs 05 and 09): tighten the
 * preloaded bolts, or press bodies that touch at a point together so their contact closes.
 */
export const FIRST_STEPS = ["tightening", "pressing"] as const
export type FirstStep = (typeof FIRST_STEPS)[number]

/**
 * Where a solve is (assemblies spec 05 §6): its step of `steps` (a preload or a press comes first,
 * named by `first`), and for a contact solve the increment being tried and the share of that
 * step's load it applies.
 */
export const SolveIncrementSchema = Schema.Struct({
  step: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  steps: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  first: Schema.optionalKey(Schema.Literals(FIRST_STEPS)),
  /** A last step that takes the load off again (nonlinear static's unload step, PRD H10). */
  last: Schema.optionalKey(Schema.Literal("unloading")),
  increment: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  load: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
}).annotate({ identifier: "SolveIncrement" })
export type SolveIncrement = typeof SolveIncrementSchema.Type

export const ProgressSchema = Schema.Struct({
  stage: Schema.Literals(RUN_STAGES),
  /** How far into `stage`: 0 when it starts, 1 when it ends. */
  withinStage: FractionSchema,
  /** How far through the whole job (for a sweep, the whole sweep). Never goes back within a job. */
  overall: FractionSchema,
  /** A contact solve's increment, while it solves; absent for a linear one. */
  increment: Schema.optionalKey(SolveIncrementSchema),
}).annotate({ identifier: "Progress" })
export type Progress = typeof ProgressSchema.Type

/**
 * "Increment 6 · 80% of the load"; with two steps the step first, named: "Step 1 of 2: tightening
 * · increment 2 · 40% of the load", "Step 2 of 2: service load", "Step 2 of 2: unloading".
 */
export const incrementWords = (i: SolveIncrement): string => {
  const named = i.first !== undefined || i.last !== undefined
  const label =
    i.step === 1 && i.first !== undefined
      ? i.first
      : i.step === i.steps && i.last !== undefined
        ? i.last
        : "service load"
  const step = i.steps > 1 ? `Step ${i.step} of ${i.steps}${named ? `: ${label}` : ""}` : null
  const increment =
    i.increment === undefined
      ? null
      : `${step === null ? "Increment" : "increment"} ${i.increment}${i.load === undefined ? "" : ` · ${Math.round(i.load * 100)}% of the load`}`
  return [step, increment].filter((p) => p !== null).join(" · ")
}

/** The share of a run each stage takes, in order; the shares add up to 1. */
export const STAGE_SHARE: Readonly<Record<RunStage, number>> = {
  meshing: 0.3,
  solving: 0.38,
  "checking-singularities": 0.24,
  post: 0.08,
}

/** Rounded to a millionth, so the shares' float sums end at exactly 1. */
const clamp = (x: number): Fraction =>
  FractionSchema.make(Math.min(1, Math.max(0, Math.round(x * 1e6) / 1e6)))

const stageStart = (stage: RunStage): number => {
  let start = 0
  for (const s of RUN_STAGES) {
    if (s === stage) return start
    start += STAGE_SHARE[s]
  }
  return start
}

/** Which part of a larger job a run is: variant `index` (from 0) of `of`, for a sweep. */
export interface PartOf {
  readonly index: number
  readonly of: number
}

/** The one producer of progress: a stage and the fraction within it, placed in its job. */
export const progressOf = (
  stage: RunStage,
  withinStage: number,
  part?: PartOf,
  increment?: SolveIncrement,
): Progress => {
  const within = clamp(withinStage)
  const run = stageStart(stage) + STAGE_SHARE[stage] * within
  const overall = part === undefined ? run : (part.index + run) / Math.max(1, part.of)
  return {
    stage,
    withinStage: within,
    overall: clamp(overall),
    ...(increment === undefined ? {} : { increment }),
  }
}

/** Progress as a whole percentage, for text: "42%". */
export const percentOf = (progress: Progress): number => Math.round(progress.overall * 100)
