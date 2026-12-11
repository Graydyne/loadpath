import {
  ANALYSIS_SCHEMAS,
  ANALYSIS_TITLE,
  AnalysisSettingsSchema,
  type AnalysisInput,
  type AnalysisInputOf,
  type AnalysisOf,
  type AnalysisSettings,
  type AnalysisType,
  CRITERIA_KEYS,
  CRITERION_FIELDS,
  CRITERION_KEYS,
  CRITERION_TEXT,
  type CriterionKey,
  GOAL_OBJECTIVES,
  type Goal,
  OBJECTIVE_TEXT,
  goalFor,
  goalText,
  objectiveOf,
  type ItemKind,
  type LoadpathError,
  type Problem,
  type QualityCheckId,
  type StudySet,
  type SuggestedFix,
  type VerdictOutcome,
  commandText,
  nonlinearOf,
  loadpathError,
  parseQuantity,
} from "@loadpath/contracts"
import { Result, Schema, Struct } from "effect"
import { listWords } from "@loadpath/text"

/*
 * How each analysis type behaves in the study: one entry per type, keyed by the contract's
 * ANALYSIS_TYPES, so a new type does not compile until it says what it needs and how it is set
 * up. Pre-solve checks, study.set and history sentences read this table; nothing in the study
 * compares an analysis type (test/no-kind-switch.test.ts).
 */

/**
 * Whether a type needs items of a kind to run ("required"), solves with them, or leaves them out.
 * "asBonded": solves a no-penetration pair as bonded and says so in a note, because a linear
 * perturbation step cannot hold a one-sided contact (docs/specs/assemblies/00-foundation.md).
 */
export type ItemUse = "required" | "used" | "asBonded" | "ignored"

export interface AnalysisKind<K extends AnalysisType> {
  /** "Static", "Frequency": the tree, history and report name the type this way. */
  readonly title: string
  /** False until this build has the type's solver: check lists AnalysisNotAvailable, run refuses. */
  readonly available: boolean
  /** Which item kinds the type solves with. */
  readonly items: { readonly [I in ItemKind]: ItemUse }
  /** The verdict outcomes the type can give. */
  readonly outcomes: readonly VerdictOutcome[]
  /** The quality checks its runs report. */
  readonly checks: readonly QualityCheckId[]
  /**
   * True when every displacement and stress it reports is linear in the loads, and its checks
   * compare ratios: a run times k is the run with every load times k (sweep-scale). A static
   * study with plasticity or large deformation is not.
   */
  readonly linearInLoads: (analysis: AnalysisOf<K>) => boolean
  /**
   * study.set's `analysis` settings applied to `base` (the current settings when the type stays,
   * the type's defaults when it changes), or why they cannot be.
   */
  readonly input: (
    base: AnalysisSettings,
    input: AnalysisInputOf<K>,
  ) => Result.Result<AnalysisSettings, LoadpathError>
  /** Whether its solve ties bonded bodies whose meshes do not share nodes (assemblies spec 03). */
  readonly ties: boolean
  /**
   * Whether it solves contact pairs (push but not pull, assemblies spec 05). A type that does not
   * refuses a contact pair before the run and names the type that can; it never solves the pair
   * as bonded without being told (PRD bolted assemblies, decision 4).
   */
  readonly contact: boolean
  /** Whether its solve carries springs, rigid links and bolts (assemblies specs 07 and 08). */
  readonly connectors: boolean
  /** A new study of this type: its default settings, with no criteria set. */
  readonly defaults: AnalysisOf<K>
  /**
   * The first study file version that holds the type. One newer than the version this build
   * writes means an older Loadpath would fail on the file, so this build does not write it.
   */
  readonly fileFrom: number
}

/**
 * Every criterion unset: what a type starts with. The no-separation requirement is absent rather
 * than null, so a study that never set it saves without it.
 */
const NO_CRITERIA = {
  targetSafetyFactor: null,
  maxDisplacement: null,
  minFrequency: null,
  avoid: [],
  minLoadFactor: null,
  maxTemperature: null,
  excitation: null,
  minLife: null,
} as const satisfies {
  readonly [K in Exclude<CriterionKey, "noSeparation" | "maxPlasticStrain">]: unknown
}

/** The criteria a type judges by, all unset: decoding drops the keys the type does not judge by. */
const noCriteria = <S extends Schema.Decoder<unknown>>(criteria: S): S["Type"] =>
  Schema.decodeUnknownSync(criteria)(NO_CRITERIA)

/**
 * Settings put together from parts each of its own type's keys: the defaults, the settings given
 * and the criteria kept. Checked, so a part from another type is a bug that says so.
 */
const isAnalysisSettings = Schema.is(AnalysisSettingsSchema)
const checkedSettings = (candidate: unknown): AnalysisSettings => {
  if (!isAnalysisSettings(candidate)) {
    throw new Error(`Analysis settings that fit no type: ${JSON.stringify(candidate)}`)
  }
  return candidate
}

/** Settings that are only the input's keys: the input's values over the base's. */
const plainInput = (
  base: AnalysisSettings,
  input: AnalysisInput,
): Result.Result<AnalysisSettings, LoadpathError> =>
  Result.succeed(checkedSettings({ ...base, ...given(input) }))

const NOT_NONLINEAR = { plasticity: false, largeDeformation: false, unload: false } as const

/**
 * A static study's nonlinear switches (PRD H10): each given one replaces the base's. Turning
 * plasticity off turns unloading off with it; unloading asked for without plasticity is refused,
 * since only a yielded part keeps a permanent set. Both off leaves `nonlinear` out: linear.
 */
const staticInput = (
  base: AnalysisSettings,
  input: AnalysisInputOf<"static">,
): Result.Result<AnalysisSettings, LoadpathError> => {
  const was = nonlinearOf(base) ?? NOT_NONLINEAR
  const plasticity = input.plasticity ?? was.plasticity
  const largeDeformation = input.largeDeformation ?? was.largeDeformation
  if (input.unload === true && !plasticity)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        "Unloading shows a permanent set only when the material can yield, and this study has no plasticity.",
        `Turn plasticity on too: ${commandText({ cmd: "study.set", analysis: { type: "static", plasticity: true, unload: true } })}.`,
        { path: ["analysis", "unload"] },
      ),
    )
  const unload = plasticity && (input.unload ?? was.unload)
  const { nonlinear: _was, ...rest } = { nonlinear: undefined, ...base }
  return Result.succeed(
    checkedSettings(
      plasticity || largeDeformation
        ? { ...rest, nonlinear: { plasticity, largeDeformation, unload } }
        : rest,
    ),
  )
}

const ROOM_TEMPERATURE = Result.getOrThrow(parseQuantity("20 °C", "temperature"))
const SIX_HUNDRED_S = Result.getOrThrow(parseQuantity("600 s", "time"))

const STRESS_CHECKS = [
  "equilibrium",
  "mesh",
  "singularity",
  "convergence",
  "rigidBody",
  "solver",
] as const satisfies readonly QualityCheckId[]

export const ANALYSIS_KIND: { readonly [K in AnalysisType]: AnalysisKind<K> } = {
  static: {
    title: ANALYSIS_TITLE.static,
    available: true,
    items: {
      support: "required",
      load: "required",
      thermal: "ignored",
      contact: "used",
      connector: "used",
      refine: "used",
      shell: "used",
      beam: "used",
    },
    outcomes: ["holds", "fails", "yields", "yieldsLocally", "unchecked", "refused"],
    checks: [...STRESS_CHECKS, "increments", "incrementSize", "curveRange", "rotation"],
    linearInLoads: (a) => a.nonlinear === undefined,
    input: staticInput,
    ties: true,
    contact: true,
    connectors: true,
    defaults: { type: "static", criteria: noCriteria(ANALYSIS_SCHEMAS.static.fields.criteria) },
    fileFrom: 3,
  },
  modal: {
    title: ANALYSIS_TITLE.modal,
    available: true,
    // A free or partly held part is allowed: its rigid modes are counted and skipped.
    items: {
      support: "used",
      load: "ignored",
      thermal: "ignored",
      contact: "asBonded",
      connector: "used",
      refine: "used",
      shell: "used",
      beam: "used",
    },
    outcomes: ["holds", "fails", "unchecked", "refused"],
    checks: ["mesh", "solver", "modesFound", "rigidModes", "massParticipation"],
    linearInLoads: () => false,
    input: plainInput,
    ties: false,
    contact: false,
    connectors: false,
    defaults: {
      type: "modal",
      modes: 6,
      range: null,
      criteria: noCriteria(ANALYSIS_SCHEMAS.modal.fields.criteria),
    },
    fileFrom: 3,
  },
  buckling: {
    title: ANALYSIS_TITLE.buckling,
    available: true,
    items: {
      support: "required",
      load: "required",
      thermal: "ignored",
      contact: "asBonded",
      connector: "used",
      refine: "used",
      shell: "used",
      beam: "used",
    },
    outcomes: ["holds", "fails", "buckles", "unchecked", "refused"],
    checks: ["mesh", "solver", "equilibrium"],
    linearInLoads: () => false,
    input: plainInput,
    ties: false,
    contact: false,
    connectors: false,
    defaults: {
      type: "buckling",
      modes: 4,
      criteria: noCriteria(ANALYSIS_SCHEMAS.buckling.fields.criteria),
    },
    fileFrom: 3,
  },
  thermal: {
    title: ANALYSIS_TITLE.thermal,
    available: true,
    // Thermal boundaries are their own item kind; supports and loads do not apply.
    items: {
      support: "ignored",
      load: "ignored",
      thermal: "required",
      contact: "asBonded",
      connector: "ignored",
      refine: "used",
      shell: "used",
      beam: "used",
    },
    outcomes: ["holds", "fails", "unchecked", "refused"],
    checks: ["mesh", "solver", "heatBalance", "convergence"],
    linearInLoads: () => false,
    input: plainInput,
    ties: false,
    contact: false,
    connectors: false,
    defaults: { type: "thermal", criteria: noCriteria(ANALYSIS_SCHEMAS.thermal.fields.criteria) },
    fileFrom: 3,
  },
  thermalStress: {
    title: ANALYSIS_TITLE.thermalStress,
    available: true,
    items: {
      support: "required",
      load: "used",
      thermal: "used",
      contact: "used",
      connector: "used",
      refine: "used",
      shell: "used",
      beam: "used",
    },
    outcomes: ["holds", "fails", "yields", "unchecked", "refused"],
    checks: ["heatBalance", ...STRESS_CHECKS],
    linearInLoads: () => false,
    input: plainInput,
    ties: false,
    contact: false,
    connectors: false,
    defaults: {
      type: "thermalStress",
      referenceTemperature: ROOM_TEMPERATURE,
      criteria: noCriteria(ANALYSIS_SCHEMAS.thermalStress.fields.criteria),
    },
    fileFrom: 3,
  },
  transientThermal: {
    title: ANALYSIS_TITLE.transientThermal,
    available: true,
    // As steady thermal: thermal boundaries, no supports or loads.
    items: {
      support: "ignored",
      load: "ignored",
      thermal: "required",
      contact: "asBonded",
      connector: "ignored",
      refine: "used",
      shell: "used",
      beam: "used",
    },
    outcomes: ["holds", "fails", "unchecked", "refused"],
    checks: ["mesh", "solver", "heatBalance", "timeStep"],
    linearInLoads: () => false,
    input: plainInput,
    ties: false,
    contact: false,
    connectors: false,
    defaults: {
      type: "transientThermal",
      duration: SIX_HUNDRED_S,
      initialTemperature: ROOM_TEMPERATURE,
      criteria: noCriteria(ANALYSIS_SCHEMAS.transientThermal.fields.criteria),
    },
    // Joins the study file with v4 (assemblies spec 01 claims it).
    fileFrom: 4,
  },
  fatigue: {
    title: ANALYSIS_TITLE.fatigue,
    available: true,
    // Post-processing of a static solve: it uses what static uses, as long as the solve stays
    // linear, so every block is the one solve scaled (no contact, no connectors).
    items: {
      support: "required",
      load: "required",
      thermal: "ignored",
      contact: "used",
      connector: "used",
      refine: "used",
      shell: "used",
      beam: "used",
    },
    outcomes: ["holds", "belowStandard", "fails", "unchecked", "refused"],
    checks: [...STRESS_CHECKS, "notch"],
    linearInLoads: () => false,
    input: plainInput,
    ties: true,
    contact: false,
    connectors: false,
    defaults: {
      type: "fatigue",
      cycle: { kind: "reversed" },
      surface: "machined",
      reliability: 0.9,
      meanStress: "goodman",
      measure: "signedVonMises",
      loading: "axial",
      size: null,
      blocks: [],
      criteria: noCriteria(ANALYSIS_SCHEMAS.fatigue.fields.criteria),
    },
    // Joins the study file with v4 (assemblies spec 01 claims it).
    fileFrom: 4,
  },
}

// ---------------------------------------------------------------------------------------------
// Criteria values in words

/** Any criterion's value, as stored. */
type CriterionValue = {
  readonly [K in CriterionKey]: (typeof CRITERION_FIELDS)[K]["Type"]
}[CriterionKey]

/**
 * A criterion's value as history writes it ("2", "0.5 mm", "1e6", "110 Hz–130 Hz", "1500 rpm"),
 * or null when unset.
 */
const criterionWords = (value: CriterionValue | undefined): string | null => {
  if (value === undefined || value === null) return null
  if (typeof value === "number") return String(value)
  if (typeof value === "boolean") return value ? "on" : "off"
  if ("text" in value) return value.text
  if ("frequency" in value) return value.frequency.text
  return value.length === 0 ? null : value.map((b) => `${b.from.text}–${b.to.text}`).join(", ")
}

/** How history names each criterion: "Set target safety factor 2". */
const CRITERION_HISTORY_NAME: { readonly [K in CriterionKey]: string } = {
  targetSafetyFactor: "target safety factor",
  maxDisplacement: "max displacement",
  noSeparation: "no separation of bolted joints",
  maxPlasticStrain: "max plastic strain",
  minFrequency: "minimum frequency",
  avoid: "frequency bands to avoid",
  minLoadFactor: "minimum load factor",
  maxTemperature: "max temperature",
  excitation: "excitation",
  minLife: "minimum life",
}

/** One criterion, before and after, for the history sentence. */
export interface CriterionChange {
  readonly criterion: string
  readonly from: string | null
  readonly to: string | null
}

const criteriaRecord = (
  analysis: AnalysisSettings,
): Partial<Record<CriterionKey, CriterionValue>> => analysis.criteria

/** The criteria study.set names, with their values before (`before`, null when unknown). */
export const criterionChanges = (
  command: StudySet,
  before: AnalysisSettings | null,
): readonly CriterionChange[] =>
  CRITERION_KEYS.flatMap((key) =>
    command[key] === undefined
      ? []
      : [
          {
            criterion: CRITERION_HISTORY_NAME[key],
            from: before === null ? null : criterionWords(criteriaRecord(before)[key]),
            to: criterionWords(command[key]),
          },
        ],
  )

// ---------------------------------------------------------------------------------------------
// study.set

/** What study.set did to the analysis: the new settings, and what a change of type dropped. */
export interface AnalysisChange {
  readonly analysis: AnalysisSettings
  /** The new type's title when the type changed; null when it stayed. */
  readonly changedTo: string | null
  /** Criteria the old type had set that the new one does not judge by, in words. */
  readonly dropped: readonly string[]
}

/** Only the keys the author gave: an absent key keeps the current setting. */
const given = (input: AnalysisInput): Partial<AnalysisSettings> =>
  Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined))

/**
 * The settings after `input`. The same type keeps its criteria and changes only the settings
 * given; a new type starts from its defaults and keeps the criteria both types judge by.
 */
/** The input applied to settings of its own type, through that type's `input`. */
const inputOf = <K extends AnalysisType>(
  base: AnalysisSettings,
  input: AnalysisInputOf<K> & { readonly type: K },
): Result.Result<AnalysisSettings, LoadpathError> => {
  // Both are the input's type: changeType passes the current settings only when they are.
  if (base.type !== input.type)
    throw new Error(`Settings of ${base.type} given ${input.type} input`)
  return ANALYSIS_KIND[input.type].input(base, input)
}

/** The input applied to settings of its own type, through that type's `input`. */
const applyInput = (
  base: AnalysisSettings,
  input: AnalysisInput,
): Result.Result<AnalysisSettings, LoadpathError> => inputOf(base, input)

const changeType = (
  current: AnalysisSettings,
  input: AnalysisInput,
): Result.Result<AnalysisChange, LoadpathError> => {
  if (input.type === current.type) {
    return Result.map(applyInput(current, input), (analysis) => ({
      analysis,
      changedTo: null,
      dropped: [],
    }))
  }
  const kind = ANALYSIS_KIND[input.type]
  const keep = CRITERIA_KEYS[input.type]
  const old = criteriaRecord(current)
  const carried = Object.fromEntries(
    keep.flatMap((k) => (old[k] === undefined ? [] : [[k, old[k]]])),
  )
  const dropped = Struct.keys(old).flatMap((k) => {
    const words = keep.includes(k) ? null : criterionWords(old[k])
    return words === null ? [] : [`the ${words} ${CRITERION_TEXT[k]}`]
  })
  // The goal stays when the new type produces its quantity (mass, always), else it goes.
  const goal = current.goal
  const keepsGoal = goal !== undefined && GOAL_OBJECTIVES[input.type].includes(objectiveOf(goal))
  const base = checkedSettings({
    ...kind.defaults,
    criteria: { ...kind.defaults.criteria, ...carried },
    ...(keepsGoal ? { goal } : {}),
  })
  return Result.map(applyInput(base, input), (analysis) => ({
    analysis,
    changedTo: kind.title,
    dropped:
      goal === undefined || keepsGoal ? dropped : [...dropped, `the goal to ${goalText(goal)}`],
  }))
}

/** A goal whose quantity the study's type does not produce. */
const notAnObjective = (analysis: AnalysisSettings, goal: Goal): LoadpathError => {
  const allowed = GOAL_OBJECTIVES[analysis.type]
  const title = ANALYSIS_KIND[analysis.type].title.toLowerCase()
  const goals = allowed.map((q) => goalText(goalFor(q)))
  return loadpathError(
    "InvalidCommand",
    `A ${title} study has no ${OBJECTIVE_TEXT[objectiveOf(goal)]} to ${"minimise" in goal ? "minimise" : "maximise"}; its goal can be to ${listWords(goals, "or")}.`,
    `Send one of those, e.g. ${commandText({ cmd: "study.goal", goal: { minimise: "mass" } })}, or change the study type first.`,
    { path: ["goal"] },
  )
}

/** study.goal applied to the study's settings: the goal set or cleared, or why it cannot be. */
export const setGoal = (
  current: AnalysisSettings,
  goal: Goal | null,
): Result.Result<AnalysisSettings, LoadpathError> => {
  const { goal: _was, ...rest } = current
  if (goal === null) return Result.succeed(checkedSettings(rest))
  if (!GOAL_OBJECTIVES[current.type].includes(objectiveOf(goal)))
    return Result.fail(notAnObjective(current, goal))
  return Result.succeed(checkedSettings({ ...rest, goal }))
}

const typeFix = (type: AnalysisType): SuggestedFix => ({
  cmd: "study.set",
  analysis: { type },
})

/** A criterion the study's type does not judge by. */
const notACriterion = (analysis: AnalysisSettings, key: CriterionKey): LoadpathError => {
  const keys = CRITERIA_KEYS[analysis.type]
  const title = ANALYSIS_KIND[analysis.type].title.toLowerCase()
  const owners = Struct.keys(CRITERIA_KEYS).filter((t) => CRITERIA_KEYS[t].includes(key))
  const owner = owners[0]
  return loadpathError(
    "InvalidCommand",
    `A ${title} study has no ${CRITERION_TEXT[key]}; its criteria are ${listWords(keys, "and")}.`,
    owner === undefined
      ? `Set one of ${listWords(keys, "or")} instead.`
      : `Set one of ${listWords(keys, "or")} instead, or change the study type first, e.g. ${commandText(typeFix(owner))}.`,
    { path: [key] },
  )
}

/** study.set's analysis and criteria applied to the study's settings, or why they cannot be. */
export const setAnalysis = (
  current: AnalysisSettings,
  command: StudySet,
): Result.Result<AnalysisChange, LoadpathError> => {
  const changed =
    command.analysis === undefined
      ? Result.succeed<AnalysisChange>({ analysis: current, changedTo: null, dropped: [] })
      : changeType(current, command.analysis)
  if (Result.isFailure(changed)) return Result.fail(changed.failure)
  const change = changed.success
  const allowed = CRITERIA_KEYS[change.analysis.type]
  const patch: Partial<Record<CriterionKey, unknown>> = {}
  for (const key of CRITERION_KEYS) {
    if (command[key] === undefined) continue
    if (!allowed.includes(key)) return Result.fail(notACriterion(change.analysis, key))
    patch[key] = command[key]
  }
  return Result.succeed({
    ...change,
    analysis: checkedSettings({
      ...change.analysis,
      criteria: { ...change.analysis.criteria, ...patch },
    }),
  })
}

// ---------------------------------------------------------------------------------------------
// Pre-solve

const unavailableText = (analysis: AnalysisSettings) => {
  const title = ANALYSIS_KIND[analysis.type].title.toLowerCase()
  const back = typeFix("static")
  return {
    message: `This build cannot run a ${title} study yet.`,
    fix: `Switch the study type back with ${commandText(back)}.`,
    command: back,
  }
}

/** The pre-solve problem for a type this build cannot solve; none for one it can. */
export const analysisProblems = (analysis: AnalysisSettings): readonly Problem[] => {
  if (ANALYSIS_KIND[analysis.type].available) return []
  const { message, fix, command } = unavailableText(analysis)
  return [{ code: "AnalysisNotAvailable", severity: "error", message, fix, command }]
}

/** The error for running a type this build cannot solve. */
export const notAvailableError = (analysis: AnalysisSettings): LoadpathError => {
  const { message, fix } = unavailableText(analysis)
  return loadpathError("AnalysisNotAvailable", message, fix, { type: analysis.type })
}

/** Why this build will not write a file of this type (`version` is the one it writes); null when it will. */
export const unsavableError = (
  analysis: AnalysisSettings,
  version: number,
): LoadpathError | null => {
  if (ANALYSIS_KIND[analysis.type].fileFrom <= version) return null
  const { fix } = unavailableText(analysis)
  const title = ANALYSIS_KIND[analysis.type].title.toLowerCase()
  return loadpathError(
    "AnalysisNotAvailable",
    `This build cannot save a ${title} study yet: an older Loadpath could not open the file.`,
    fix,
    { type: analysis.type },
  )
}

/** What study.run answers for a type this build cannot solve; null when it can. */
export const analysisUnavailable = (analysis: AnalysisSettings): LoadpathError | null =>
  ANALYSIS_KIND[analysis.type].available ? null : notAvailableError(analysis)

/** Whether every response of a study with these settings scales with its loads (sweep-scale). */
export const linearInLoads = (analysis: AnalysisSettings): boolean => linearOf(analysis)

const linearOf = <K extends AnalysisType>(a: AnalysisOf<K> & { readonly type: K }): boolean =>
  ANALYSIS_KIND[a.type].linearInLoads(a)

/** Whether the study's type needs at least one item of `kind` to run. */
export const requiresItems = (analysis: AnalysisSettings, kind: ItemKind): boolean =>
  ANALYSIS_KIND[analysis.type].items[kind] === "required"
