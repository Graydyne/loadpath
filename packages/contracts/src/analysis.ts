import { Schema } from "effect"
import { FrequencySchema, LengthSchema, TemperatureSchema } from "./quantities"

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

export const ANALYSIS_TYPES = ["static", "modal", "buckling", "thermal", "thermalStress"] as const
export type AnalysisType = (typeof ANALYSIS_TYPES)[number]

/** What a person calls each type: the study tree, history sentences, the report and errors. */
export const ANALYSIS_TITLE: { readonly [K in AnalysisType]: string } = {
  static: "Static",
  modal: "Frequency",
  buckling: "Buckling",
  thermal: "Thermal",
  thermalStress: "Thermal stress",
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
        "Static and thermal stress: pass/fail threshold on minimum safety factor (yield / von Mises), e.g. 2; null clears it.",
    },
  ),
  maxDisplacement: Schema.NullOr(LengthSchema).annotate({
    description:
      'Static and thermal stress: pass/fail threshold on peak displacement, e.g. "0.5 mm"; null clears it.',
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
} as const
export type CriterionKey = keyof typeof CRITERION_FIELDS
export const CRITERION_KEYS = Object.keys(CRITERION_FIELDS) as readonly CriterionKey[]

/** Stored criteria: as the command takes them, except a stored safety target is any number. */
const STORED_CRITERIA = {
  ...CRITERION_FIELDS,
  targetSafetyFactor: Schema.NullOr(Schema.Finite),
} as const

const criteria = <const Keys extends readonly CriterionKey[]>(keys: Keys) =>
  Schema.Struct(
    Object.fromEntries(keys.map((k) => [k, STORED_CRITERIA[k]])) as {
      readonly [P in Keys[number]]: (typeof STORED_CRITERIA)[P]
    },
  )

/** How a person reads each criterion key, for errors and history sentences. */
export const CRITERION_TEXT: { readonly [K in CriterionKey]: string } = {
  targetSafetyFactor: "safety factor target",
  maxDisplacement: "displacement limit",
  minFrequency: "minimum frequency",
  avoid: "frequency bands to avoid",
  minLoadFactor: "minimum load factor",
  maxTemperature: "temperature limit",
}

// ---------------------------------------------------------------------------------------------
// Settings per type

const Modes = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
  description: "How many modes to find, 1 to 50.",
})

/** The settings and criteria each type stores: one member per type, tagged by `type`. */
export const ANALYSIS_SCHEMAS = {
  static: Schema.Struct({
    type: Schema.Literal("static"),
    criteria: criteria(["targetSafetyFactor", "maxDisplacement"]),
  }),
  modal: Schema.Struct({
    type: Schema.Literal("modal"),
    modes: Modes,
    /** Search only this band; null searches from 0 Hz up. */
    range: Schema.NullOr(FrequencyBandSchema),
    criteria: criteria(["minFrequency", "avoid"]),
  }),
  buckling: Schema.Struct({
    type: Schema.Literal("buckling"),
    modes: Modes,
    criteria: criteria(["minLoadFactor"]),
  }),
  thermal: Schema.Struct({
    type: Schema.Literal("thermal"),
    criteria: criteria(["maxTemperature"]),
  }),
  thermalStress: Schema.Struct({
    type: Schema.Literal("thermalStress"),
    /** The temperature at which the part is stress-free. */
    referenceTemperature: TemperatureSchema,
    criteria: criteria(["targetSafetyFactor", "maxDisplacement", "maxTemperature"]),
  }),
} as const satisfies { readonly [K in AnalysisType]: Schema.Top }

export const AnalysisSettingsSchema = Schema.Union([
  ANALYSIS_SCHEMAS.static,
  ANALYSIS_SCHEMAS.modal,
  ANALYSIS_SCHEMAS.buckling,
  ANALYSIS_SCHEMAS.thermal,
  ANALYSIS_SCHEMAS.thermalStress,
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
export const matchAnalysis = <R>(analysis: AnalysisSettings, table: AnalysisTable<R>): R =>
  (table[analysis.type] as (a: AnalysisSettings) => R)(analysis)

/** The criterion keys each type judges by, from its schema: what study.set accepts for it. */
export const CRITERIA_KEYS: { readonly [K in AnalysisType]: readonly CriterionKey[] } = {
  static: Object.keys(ANALYSIS_SCHEMAS.static.fields.criteria.fields) as CriterionKey[],
  modal: Object.keys(ANALYSIS_SCHEMAS.modal.fields.criteria.fields) as CriterionKey[],
  buckling: Object.keys(ANALYSIS_SCHEMAS.buckling.fields.criteria.fields) as CriterionKey[],
  thermal: Object.keys(ANALYSIS_SCHEMAS.thermal.fields.criteria.fields) as CriterionKey[],
  thermalStress: Object.keys(
    ANALYSIS_SCHEMAS.thermalStress.fields.criteria.fields,
  ) as CriterionKey[],
}

/**
 * What study.set's `analysis` takes: the type and its settings, each optional (defaults apply
 * on a change of type; absent keeps the current value). Criteria are not here: they stay flat.
 */
export const ANALYSIS_INPUT_SCHEMAS = {
  static: Schema.Struct({ type: Schema.Literal("static") }),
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
} as const satisfies { readonly [K in AnalysisType]: Schema.Top }

export const AnalysisInputSchema = Schema.Union([
  ANALYSIS_INPUT_SCHEMAS.static,
  ANALYSIS_INPUT_SCHEMAS.modal,
  ANALYSIS_INPUT_SCHEMAS.buckling,
  ANALYSIS_INPUT_SCHEMAS.thermal,
  ANALYSIS_INPUT_SCHEMAS.thermalStress,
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
  }),
}

/**
 * The safety-factor target and displacement limit of a type that judges stress (static, thermal
 * stress), else null: what stress verdicts, plots and report settings read.
 */
export const stressCriteriaOf = (analysis: AnalysisSettings): StressCriteria | null =>
  matchAnalysis(analysis, STRESS_CRITERIA)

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
] as const
export type AnyResultField = (typeof ALL_RESULT_FIELDS)[number]

/** The result fields each type publishes: render and probe accept only these. */
export const ANALYSIS_FIELDS: { readonly [K in AnalysisType]: readonly AnyResultField[] } = {
  static: ["vonMises", "displacement", "safetyFactor", "error", "principalMax", "principalMin"],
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
}

/** The `--assert` and sweep metric names each type is judged by (quality and pass apply to all). */
export const ANALYSIS_METRICS: { readonly [K in AnalysisType]: readonly string[] } = {
  static: ["sf", "disp", "vm"],
  modal: ["f1"],
  buckling: ["bf"],
  thermal: ["tmax"],
  thermalStress: ["sf", "disp", "vm", "tmax"],
}
