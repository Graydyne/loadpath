import type { StudyCriteria } from "./criterion-ranking"
import { Effect, Schema, Struct } from "effect"
import {
  BlockSchema,
  CycleSchema,
  CyclesSchema,
  LOADINGS,
  MEAN_STRESS_MODELS,
  RELIABILITIES,
  STRESS_MEASURES,
  SURFACES,
} from "./analysis/fatigue"
import { ExcitationSchema } from "./analysis/modal"
import { type Objective, goalSchemaOf } from "./goal"
import { DurationSchema, FrequencySchema, LengthSchema, TemperatureSchema } from "./quantities"

export {
  type Block,
  BlockSchema,
  type Cycle,
  type CycleCount,
  type Cycles,
  CycleSchema,
  CyclesSchema,
  LOADINGS,
  type Loading,
  MEAN_STRESS_MODELS,
  MEAN_STRESS_WORDS,
  type MeanStressModel,
  RELIABILITIES,
  type Reliability,
  STRESS_MEASURES,
  STRESS_MEASURE_WORDS,
  type StressMeasure,
  SURFACES,
  SURFACE_WORDS,
  type Surface,
  parseCycles,
} from "./analysis/fatigue"
export { type Excitation, ExcitationSchema } from "./analysis/modal"

/*
 * The study's analysis type: a closed list, and one table per concern keyed by it. Every layer
 * (study, solver, server pipeline, plots, report, text, web) has its own table of the same
 * shape, `{ readonly [K in AnalysisType]: … }`, so a new type does not compile until every layer
 * says how it behaves. No code outside those tables compares an analysis type
 * (test/no-kind-switch.test.ts).
 *
 * The study holds one `AnalysisSettings` value: the type, its settings and its own criteria, so
 * a frequency study cannot hold a safety-factor target. Criteria keys stay flat on study.set; the
 * study parses them into the current type's member (`@loadpath/study` analysis-kinds.ts).
 */

export const ANALYSIS_TYPES = [
  "static",
  "modal",
  "buckling",
  "thermal",
  "thermalStress",
  "transientThermal",
  "fatigue",
] as const
export type AnalysisType = (typeof ANALYSIS_TYPES)[number]

/** What a person calls each type: the study tree, history sentences, the report and errors. */
export const ANALYSIS_TITLE: { readonly [K in AnalysisType]: string } = {
  static: "Static",
  modal: "Frequency",
  buckling: "Buckling",
  thermal: "Thermal",
  thermalStress: "Thermal stress",
  transientThermal: "Transient thermal",
  fatigue: "Fatigue",
}

// ---------------------------------------------------------------------------------------------
// Criteria: each criterion is one key, shared by every type that judges by it.

/** A band of frequencies, `from` below `to`. */
export const FrequencyBandSchema = Schema.Struct({
  from: FrequencySchema,
  to: FrequencySchema,
})
  .check(
    Schema.makeFilter(
      (b) => b.from.value < b.to.value || "a band's `from` must be below its `to`.",
    ),
  )
  .annotate({ identifier: "FrequencyBand", description: 'e.g. {"from": "110 Hz", "to": "130 Hz"}' })
export type FrequencyBand = typeof FrequencyBandSchema.Type

/**
 * Every criterion as study.set takes it (flat, next to `name`): null clears a criterion, and an
 * absent key keeps it. Stored criteria use the same schemas (see STORED_CRITERIA).
 */
export const CRITERION_FIELDS = {
  targetSafetyFactor: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1))).annotate(
    {
      description:
        "Static and thermal stress: least safety factor (yield / von Mises); fatigue: least fatigue safety factor at the required life. e.g. 2; null clears it.",
    },
  ),
  maxDisplacement: Schema.NullOr(LengthSchema).annotate({
    description:
      'Static and thermal stress: pass/fail threshold on peak displacement, e.g. "0.5 mm"; null clears it.',
  }),
  noSeparation: Schema.NullOr(Schema.Boolean).annotate({
    description:
      "Static: true fails the verdict if a preloaded bolted joint separates; null clears it.",
  }),
  maxPlasticStrain: Schema.NullOr(
    Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1, exclusiveMinimum: true })),
  ).annotate({
    description:
      "Static with plasticity: the largest equivalent plastic strain allowed, a fraction (0.02 for 2%; default 0.05, or half the elongation if less); null clears it.",
  }),
  minFrequency: Schema.NullOr(FrequencySchema).annotate({
    description: 'Frequency: the first mode must be above this, e.g. "100 Hz"; null clears it.',
  }),
  avoid: Schema.Array(FrequencyBandSchema).annotate({
    description:
      'Frequency: bands no mode may fall in, e.g. [{"from": "110 Hz", "to": "130 Hz"}]; [] clears them.',
  }),
  minLoadFactor: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThan(0))).annotate({
    description:
      "Buckling: the first buckling load factor must be at least this, e.g. 2; null clears it.",
  }),
  maxTemperature: Schema.NullOr(TemperatureSchema).annotate({
    description:
      'Thermal and thermal stress: the hottest point must stay below this, e.g. "100 °C"; null clears it.',
  }),
  excitation: Schema.NullOr(ExcitationSchema).annotate({
    description:
      'Frequency: what shakes the part, e.g. {"frequency": "1500 rpm"}; modes are kept √2× away from it. null clears it.',
  }),
  minLife: Schema.NullOr(CyclesSchema).annotate({
    description:
      'Fatigue: the part must last at least this many cycles, e.g. "1e6"; null clears it.',
  }),
} as const
export type CriterionKey = keyof typeof CRITERION_FIELDS
export const CRITERION_KEYS: readonly CriterionKey[] = Struct.keys(CRITERION_FIELDS)

/**
 * Stored criteria: as the command takes them, except a stored safety target is any number, and the
 * no-separation requirement and the plastic strain limit are written only once someone set them,
 * so a study that never used them saves as it did before they existed.
 */
const STORED_CRITERIA = {
  ...CRITERION_FIELDS,
  targetSafetyFactor: Schema.NullOr(Schema.Finite),
  noSeparation: Schema.optionalKey(CRITERION_FIELDS.noSeparation),
  maxPlasticStrain: Schema.optionalKey(CRITERION_FIELDS.maxPlasticStrain),
} as const

const criteria = <const Keys extends readonly CriterionKey[]>(keys: Keys) =>
  Schema.Struct(Struct.pick(STORED_CRITERIA, keys))

/** How a person reads each criterion key, for errors and history sentences. */
export const CRITERION_TEXT: { readonly [K in CriterionKey]: string } = {
  targetSafetyFactor: "safety factor target",
  maxDisplacement: "displacement limit",
  noSeparation: "no-separation requirement",
  maxPlasticStrain: "plastic strain limit",
  minFrequency: "minimum frequency",
  avoid: "frequency bands to avoid",
  minLoadFactor: "minimum load factor",
  maxTemperature: "temperature limit",
  excitation: "excitation frequency",
  minLife: "minimum life",
}

// ---------------------------------------------------------------------------------------------
// Goals: what each type's runs can be made better in (goal.ts)

/** The quantities each type's runs produce, so the objectives a goal of that type may name. */
export const GOAL_OBJECTIVES: { readonly [K in AnalysisType]: readonly Objective[] } = {
  static: ["mass", "peakStress", "displacement", "safetyFactor"],
  modal: ["mass", "frequency"],
  buckling: ["mass", "loadFactor"],
  thermal: ["mass"],
  thermalStress: ["mass", "peakStress", "displacement", "safetyFactor"],
  transientThermal: ["mass"],
  fatigue: ["mass"],
}

/** A type's goal, absent while none is set (the design loop is opt-in). */
const goal = (type: AnalysisType) => Schema.optionalKey(goalSchemaOf(GOAL_OBJECTIVES[type]))

// ---------------------------------------------------------------------------------------------
// Settings per type

/**
 * A static study's nonlinear options (PRD H10): plasticity on each material's cited true
 * stress-strain curve, large deformation (`NLGEOM`), and an unload step after the load for the
 * permanent set and residual stress. Absent on a linear study, so its file reads as before.
 * Unloading only shows something when the material can yield, so it needs plasticity.
 */
export const NonlinearSchema = Schema.Struct({
  plasticity: Schema.Boolean,
  largeDeformation: Schema.Boolean,
  unload: Schema.Boolean,
})
  .check(
    Schema.makeFilter(
      (n) =>
        n.plasticity ||
        n.largeDeformation ||
        "a nonlinear study has plasticity, large deformation or both; leave `nonlinear` out for a linear one.",
    ),
    Schema.makeFilter(
      (n) =>
        !n.unload ||
        n.plasticity ||
        "unloading leaves a permanent set only when the material can yield: turn plasticity on too.",
    ),
  )
  .annotate({ identifier: "Nonlinear" })
export type Nonlinear = typeof NonlinearSchema.Type

const Modes = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
  description: "How many modes to find, 1 to 50.",
})

/** The settings and criteria each type stores: one member per type, tagged by `type`. */
export const ANALYSIS_SCHEMAS = {
  static: Schema.Struct({
    type: Schema.Literal("static"),
    /** Absent: linear (small deformation, linear elastic materials). */
    nonlinear: Schema.optionalKey(NonlinearSchema),
    criteria: criteria([
      "targetSafetyFactor",
      "maxDisplacement",
      "noSeparation",
      "maxPlasticStrain",
    ]),
    goal: goal("static"),
  }),
  modal: Schema.Struct({
    type: Schema.Literal("modal"),
    modes: Modes,
    /** Search only this band; null searches from 0 Hz up. */
    range: Schema.NullOr(FrequencyBandSchema),
    criteria: criteria(["minFrequency", "avoid"]),
    goal: goal("modal"),
  }),
  buckling: Schema.Struct({
    type: Schema.Literal("buckling"),
    modes: Modes,
    criteria: criteria(["minLoadFactor"]),
    goal: goal("buckling"),
  }),
  thermal: Schema.Struct({
    type: Schema.Literal("thermal"),
    criteria: criteria(["maxTemperature"]),
    goal: goal("thermal"),
  }),
  thermalStress: Schema.Struct({
    type: Schema.Literal("thermalStress"),
    /** The temperature at which the part is stress-free. */
    referenceTemperature: TemperatureSchema,
    criteria: criteria(["targetSafetyFactor", "maxDisplacement", "maxTemperature"]),
    goal: goal("thermalStress"),
  }),
  transientThermal: Schema.Struct({
    type: Schema.Literal("transientThermal"),
    /** How long the heating runs. */
    duration: DurationSchema,
    /** The part's temperature when the heating starts. */
    initialTemperature: TemperatureSchema,
    criteria: criteria(["maxTemperature"]),
    goal: goal("transientThermal"),
  }),
  fatigue: Schema.Struct({
    type: Schema.Literal("fatigue"),
    cycle: CycleSchema,
    // Added after the type's first files: each key reads its default when a file leaves it out.
    surface: Schema.Literals(SURFACES).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("machined")),
    ),
    /** Survival probability; 0.5 is the curve's own (no factor). */
    reliability: Schema.Literals(RELIABILITIES).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(0.9)),
    ),
    /** For a curve measured at zero mean stress; a curve with its own mean-stress fit ignores it. */
    meanStress: Schema.Literals(MEAN_STRESS_MODELS).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("goodman")),
    ),
    measure: Schema.Literals(STRESS_MEASURES).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("signedVonMises")),
    ),
    loading: Schema.Literals(LOADINGS).pipe(Schema.withDecodingDefaultKey(Effect.succeed("axial"))),
    /** The governing section's diameter, for Marin's size factor; null: no size factor. */
    size: Schema.NullOr(LengthSchema).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
    /** A load spectrum; empty: the loads cycled as `cycle`, judged against minLife. */
    blocks: Schema.Array(BlockSchema).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
    criteria: Schema.Struct({
      minLife: STORED_CRITERIA.minLife,
      // The fatigue safety factor's target joined after the type's first files: absent reads null.
      targetSafetyFactor: STORED_CRITERIA.targetSafetyFactor.pipe(
        Schema.withDecodingDefaultKey(Effect.succeed(null)),
      ),
    }),
    goal: goal("fatigue"),
  }),
} as const satisfies { readonly [K in AnalysisType]: Schema.Top }

export const AnalysisSettingsSchema = Schema.Union([
  ANALYSIS_SCHEMAS.static,
  ANALYSIS_SCHEMAS.modal,
  ANALYSIS_SCHEMAS.buckling,
  ANALYSIS_SCHEMAS.thermal,
  ANALYSIS_SCHEMAS.thermalStress,
  ANALYSIS_SCHEMAS.transientThermal,
  ANALYSIS_SCHEMAS.fatigue,
]).annotate({ identifier: "AnalysisSettings" })
export type AnalysisSettings = typeof AnalysisSettingsSchema.Type
export type AnalysisOf<K extends AnalysisType> = Extract<AnalysisSettings, { readonly type: K }>
export type CriteriaOf<K extends AnalysisType> = AnalysisOf<K>["criteria"]

/** One function per analysis type, each taking that type's settings. */
export type AnalysisTable<R> = { readonly [K in AnalysisType]: (analysis: AnalysisOf<K>) => R }

/**
 * Run the table entry for the settings' type. With `matchSummary`, the one place an analysis type
 * is looked at: per-type behaviour is a table passed here, never a comparison of `type`.
 */
export const matchAnalysis = <R>(analysis: AnalysisSettings, table: AnalysisTable<R>): R => {
  const run = <K extends AnalysisType>(settings: AnalysisOf<K> & { readonly type: K }): R =>
    table[settings.type](settings)
  return run(analysis)
}

/** The criterion keys each type judges by, from its schema: what study.set accepts for it. */
export const CRITERIA_KEYS: { readonly [K in AnalysisType]: readonly CriterionKey[] } = {
  static: Struct.keys(ANALYSIS_SCHEMAS.static.fields.criteria.fields),
  modal: Struct.keys(ANALYSIS_SCHEMAS.modal.fields.criteria.fields),
  buckling: Struct.keys(ANALYSIS_SCHEMAS.buckling.fields.criteria.fields),
  thermal: Struct.keys(ANALYSIS_SCHEMAS.thermal.fields.criteria.fields),
  thermalStress: Struct.keys(ANALYSIS_SCHEMAS.thermalStress.fields.criteria.fields),
  transientThermal: Struct.keys(ANALYSIS_SCHEMAS.transientThermal.fields.criteria.fields),
  fatigue: Struct.keys(ANALYSIS_SCHEMAS.fatigue.fields.criteria.fields),
}

/**
 * What study.set's `analysis` takes: the type and its settings, each optional (defaults apply
 * on a change of type; absent keeps the current value). Criteria are not here: they stay flat.
 */
export const ANALYSIS_INPUT_SCHEMAS = {
  static: Schema.Struct({
    type: Schema.Literal("static"),
    plasticity: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "Let the material yield on its true stress-strain curve (each material needs one, with its source); the verdict then judges plastic strain. Default false.",
      }),
    ),
    largeDeformation: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "Follow large rotations and deflections (thin flexures, NLGEOM); loads keep their direction. Default false.",
      }),
    ),
    unload: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "With plasticity: take the load off afterwards, for the permanent set and residual stress. Default false.",
      }),
    ),
  }),
  modal: Schema.Struct({
    type: Schema.Literal("modal"),
    modes: Schema.optionalKey(
      Modes.annotate({ description: "How many modes, 1 to 50 (default 6)." }),
    ),
    range: Schema.optionalKey(
      Schema.NullOr(FrequencyBandSchema).annotate({
        description: "Search only this band; null searches from 0 Hz up (default).",
      }),
    ),
  }),
  buckling: Schema.Struct({
    type: Schema.Literal("buckling"),
    modes: Schema.optionalKey(
      Modes.annotate({ description: "How many buckling modes, 1 to 50 (default 4)." }),
    ),
  }),
  thermal: Schema.Struct({ type: Schema.Literal("thermal") }),
  thermalStress: Schema.Struct({
    type: Schema.Literal("thermalStress"),
    referenceTemperature: Schema.optionalKey(
      TemperatureSchema.annotate({
        description: 'The stress-free temperature, e.g. "20 °C" (default).',
      }),
    ),
  }),
  transientThermal: Schema.Struct({
    type: Schema.Literal("transientThermal"),
    duration: Schema.optionalKey(
      DurationSchema.annotate({
        description: 'How long the heating runs, e.g. "600 s" (default).',
      }),
    ),
    initialTemperature: Schema.optionalKey(
      TemperatureSchema.annotate({
        description: 'The temperature at the start, e.g. "20 °C" (default).',
      }),
    ),
  }),
  fatigue: Schema.Struct({
    type: Schema.Literal("fatigue"),
    cycle: Schema.optionalKey(
      CycleSchema.annotate({
        description: 'How the load is cycled (default {"kind": "reversed"}).',
      }),
    ),
    surface: Schema.optionalKey(
      Schema.Literals(SURFACES).annotate({ description: 'Surface finish (default "machined").' }),
    ),
    reliability: Schema.optionalKey(
      Schema.Literals(RELIABILITIES).annotate({
        description: "Survival probability (default 0.9; 0.5 is the curve's own).",
      }),
    ),
    meanStress: Schema.optionalKey(
      Schema.Literals(MEAN_STRESS_MODELS).annotate({
        description: 'Mean-stress correction (default "goodman").',
      }),
    ),
    measure: Schema.optionalKey(
      Schema.Literals(STRESS_MEASURES).annotate({
        description:
          'Equivalent stress: "signedVonMises" (default, ductile metals) or "maxPrincipal" (brittle-ish).',
      }),
    ),
    loading: Schema.optionalKey(
      Schema.Literals(LOADINGS).annotate({
        description:
          'How the governing stress is carried, for a rotating-bending curve (default "axial", the cautious one).',
      }),
    ),
    size: Schema.optionalKey(
      Schema.NullOr(LengthSchema).annotate({
        description: 'Governing section diameter for the size factor, e.g. "20 mm"; null: none.',
      }),
    ),
    blocks: Schema.optionalKey(
      Schema.Array(BlockSchema).annotate({
        description:
          'A load spectrum summed by Miner\'s rule, e.g. [{"scale": 1, "cycle": {"kind": "reversed"}, "cycles": "1e5"}]; [] clears it.',
      }),
    ),
  }),
} as const satisfies { readonly [K in AnalysisType]: Schema.Top }

export const AnalysisInputSchema = Schema.Union([
  ANALYSIS_INPUT_SCHEMAS.static,
  ANALYSIS_INPUT_SCHEMAS.modal,
  ANALYSIS_INPUT_SCHEMAS.buckling,
  ANALYSIS_INPUT_SCHEMAS.thermal,
  ANALYSIS_INPUT_SCHEMAS.thermalStress,
  ANALYSIS_INPUT_SCHEMAS.transientThermal,
  ANALYSIS_INPUT_SCHEMAS.fatigue,
]).annotate({
  identifier: "AnalysisInput",
  description:
    'The analysis type and its settings, e.g. {"type": "static"} or {"type": "modal", "modes": 6}. Changing type keeps supports, loads and named sets and drops criteria the new type does not judge by.',
})
export type AnalysisInput = typeof AnalysisInputSchema.Type
export type AnalysisInputOf<K extends AnalysisType> = Extract<AnalysisInput, { readonly type: K }>

/** The criteria a stress result is judged by: a safety-factor target and a displacement limit. */
export type StressCriteria = CriteriaOf<"static">

const STRESS_CRITERIA: AnalysisTable<StressCriteria | null> = {
  static: (a) => a.criteria,
  modal: () => null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: ({ criteria: { targetSafetyFactor, maxDisplacement } }) => ({
    targetSafetyFactor,
    maxDisplacement,
    noSeparation: null,
    maxPlasticStrain: null,
  }),
  transientThermal: () => null,
  // Fatigue judges life, not a safety factor on yield (09-fatigue).
  fatigue: () => null,
}

/**
 * The safety-factor target and displacement limit of a type that judges stress (static, thermal
 * stress), else null: what stress verdicts, plots and report settings read.
 */
export const stressCriteriaOf = (analysis: AnalysisSettings): StressCriteria | null =>
  matchAnalysis(analysis, STRESS_CRITERIA)

const NONLINEAR: AnalysisTable<Nonlinear | null> = {
  static: (a) => a.nonlinear ?? null,
  modal: () => null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: () => null,
  transientThermal: () => null,
  fatigue: () => null,
}

/** A static study's nonlinear options (plasticity, large deformation, unloading); null when linear. */
export const nonlinearOf = (analysis: AnalysisSettings): Nonlinear | null =>
  matchAnalysis(analysis, NONLINEAR)

/** A lower bound a design must reach; `set: false` is the one every verdict holds unasked (1). */
export interface GoalFloor {
  readonly limit: number
  readonly set: boolean
}

/** A limit a criterion sets, with its value in the internal unit and as written. */
export interface GoalLimit {
  readonly limit: number
  readonly text: string
}

/**
 * The constraints a goal is held to: the study's own criteria with a number to compare (a goal
 * never disagrees with the verdict), plus the floors every verdict keeps without a criterion: a
 * stress study fails below a safety factor of 1, a buckling study below a load factor of 1. Every
 * other criterion is held to through the run's verdict (criterion-ranking.ts).
 */
export interface GoalLimits {
  readonly safetyFactor: GoalFloor | null
  readonly displacement: GoalLimit | null
  readonly frequency: GoalLimit | null
  readonly loadFactor: GoalFloor | null
  /** The study's criteria as they are now, which each run's verdict is held to. */
  readonly criteria: StudyCriteria
}

type Limits = Omit<GoalLimits, "criteria">

const NO_LIMITS: Limits = {
  safetyFactor: null,
  displacement: null,
  frequency: null,
  loadFactor: null,
}

const floor = (value: number | null): GoalFloor =>
  value === null ? { limit: 1, set: false } : { limit: value, set: true }

const stressLimits = (c: StressCriteria): Limits => ({
  ...NO_LIMITS,
  safetyFactor: floor(c.targetSafetyFactor),
  displacement:
    c.maxDisplacement === null
      ? null
      : { limit: c.maxDisplacement.value, text: c.maxDisplacement.text },
})

const GOAL_LIMITS: AnalysisTable<Limits> = {
  static: (a) => stressLimits(a.criteria),
  modal: (a) => ({
    ...NO_LIMITS,
    frequency:
      a.criteria.minFrequency === null
        ? null
        : { limit: a.criteria.minFrequency.value, text: a.criteria.minFrequency.text },
  }),
  buckling: (a) => ({ ...NO_LIMITS, loadFactor: floor(a.criteria.minLoadFactor) }),
  thermal: () => NO_LIMITS,
  thermalStress: (a) =>
    stressLimits({
      targetSafetyFactor: a.criteria.targetSafetyFactor,
      maxDisplacement: a.criteria.maxDisplacement,
      noSeparation: null,
      maxPlasticStrain: null,
    }),
  transientThermal: () => NO_LIMITS,
  fatigue: () => NO_LIMITS,
}

/** The constraints a goal of this study is held to (GoalLimits). */
export const goalLimitsOf = (analysis: AnalysisSettings): GoalLimits => ({
  ...matchAnalysis(analysis, GOAL_LIMITS),
  criteria: analysis.criteria,
})

// ---------------------------------------------------------------------------------------------
// What each type publishes

/** Every result field any type publishes. */
export const ALL_RESULT_FIELDS = [
  "vonMises",
  "displacement",
  "safetyFactor",
  "error",
  "principalMax",
  "principalMin",
  "modeShape",
  "bucklingShape",
  "temperature",
  "heatFlux",
  "damage",
  "plasticStrain",
] as const
export type AnyResultField = (typeof ALL_RESULT_FIELDS)[number]

/** The result fields each type publishes: render and probe accept only these. */
export const ANALYSIS_FIELDS: { readonly [K in AnalysisType]: readonly AnyResultField[] } = {
  // Plastic strain only on a run with plasticity: render and probe refuse it on a linear run.
  static: [
    "vonMises",
    "displacement",
    "safetyFactor",
    "error",
    "principalMax",
    "principalMin",
    "plasticStrain",
  ],
  modal: ["modeShape"],
  buckling: ["bucklingShape", "vonMises"],
  thermal: ["temperature", "heatFlux"],
  thermalStress: [
    "vonMises",
    "displacement",
    "safetyFactor",
    "error",
    "principalMax",
    "principalMin",
    "temperature",
    "heatFlux",
  ],
  transientThermal: ["temperature", "heatFlux"],
  fatigue: [
    "damage",
    "vonMises",
    "displacement",
    "safetyFactor",
    "error",
    "principalMax",
    "principalMin",
  ],
}

/** The `--assert` and sweep metric names each type is judged by (quality and pass apply to all). */
export const ANALYSIS_METRICS: { readonly [K in AnalysisType]: readonly string[] } = {
  static: ["sf", "disp", "vm"],
  modal: ["f1"],
  buckling: ["bf"],
  thermal: ["tmax"],
  thermalStress: ["sf", "disp", "vm", "tmax"],
  transientThermal: ["tmax"],
  fatigue: ["life"],
}
