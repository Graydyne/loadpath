import { Result, Schema } from "effect"
import type { AnalysisType } from "./analysis"
import { LOOK_COMMANDS } from "./catalog"
import { APP_VIEWS, MutatingCommandSchema, REPORT_FORMATS, VIEW_SETTING_FIELDS } from "./commands"
import {
  type LoadpathError,
  type LoadpathErrorReply,
  LoadpathErrorReplyJsonSchema,
  errorFromReply,
} from "./errors"
import { AxisSchema, EdgeIdSchema, FaceIdSchema, ItemIdSchema, Vec3Schema } from "./geometry"
import { ProgressSchema } from "./progress"

// ---------------------------------------------------------------------------------------------
// Authors and history

export const AuthorSchema = Schema.Struct({
  kind: Schema.Literals(["human", "agent"]),
  name: Schema.NonEmptyString,
}).annotate({ identifier: "Author" })
export type Author = typeof AuthorSchema.Type

const IsoTimestamp = Schema.String.check(
  Schema.makeFilter((s) => !Number.isNaN(Date.parse(s)) || "must be an ISO 8601 timestamp"),
)

export const HistoryEntrySchema = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^h-[1-9][0-9]*$/)),
  cmd: MutatingCommandSchema,
  author: AuthorSchema,
  at: IsoTimestamp,
  /**
   * What the change did, in words and without its author, written when it was applied (it can
   * name values the change replaced): "Updated Force-1: 500 N → 750 N". Never a face id.
   * Absent only in study files written before sentences were recorded.
   */
  sentence: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "HistoryEntry" })
export type HistoryEntry = typeof HistoryEntrySchema.Type

// ---------------------------------------------------------------------------------------------
// Pre-solve problems

export const PROBLEM_CODES = [
  // The study's analysis type has no solver in this build yet.
  "AnalysisNotAvailable",
  "NoGeometry",
  "NoMaterial",
  "NoSupports",
  "NoLoads",
  "UnderConstrained",
  "FreeBody",
  "SelectorUnresolved",
  "SuspiciousMagnitude",
  "LoadOnSupportedFace",
  // A support or bearing load on faces of the wrong shape, or a bearing load pushing along its
  // hole; the same codes support.add and load.add fail with.
  "SlidingNeedsPlane",
  "TargetNotCylindrical",
  "BearingAlongAxis",
  "BearingFacesMissLoad",
  // The setup does not match study.check's `expect`: the request's facts.
  "LoadMissing",
  "LoadUnexpected",
  "LoadKindMismatch",
  "LoadValueMismatch",
  "LoadDirectionMismatch",
  "LoadPlaceMismatch",
  "SupportMissing",
  "SupportUnexpected",
  "SupportKindMismatch",
  "MaterialMismatch",
  "CriterionMismatch",
] as const
export type ProblemCode = (typeof PROBLEM_CODES)[number]

/**
 * A rigid-body motion the supports leave free, for clients to phrase in their own words: slide
 * along or turn about an axis. `axis` is null when it is not a principal axis.
 */
export const FreeMotionSchema = Schema.Struct({
  kind: Schema.Literals(["slide", "turn"]),
  axis: Schema.NullOr(Schema.Literals(["X", "Y", "Z"])),
}).annotate({ identifier: "FreeMotion" })
export type FreeMotion = typeof FreeMotionSchema.Type

/**
 * A setup command that acts on a summary's advice or a problem, as JSON (e.g. {"cmd": "mesh.set", "size":
 * "fine"}). Human sentences (messages, notes, advice) never name commands; agents read this field
 * (the MCP formatter prints it), people read the sentence. Matches how errors carry a fix.
 */
export const SuggestedFixSchema = Schema.toEncoded(MutatingCommandSchema).annotate({
  identifier: "SuggestedFix",
})
export type SuggestedFix = typeof SuggestedFixSchema.Type

export const ProblemSchema = Schema.Struct({
  code: Schema.Literals(PROBLEM_CODES),
  severity: Schema.Literals(["error", "warning"]),
  message: Schema.String,
  fix: Schema.String,
  items: Schema.optionalKey(Schema.Array(ItemIdSchema)),
  faces: Schema.optionalKey(Schema.Array(FaceIdSchema)),
  /**
   * UnderConstrained: the free motions as data. `message` says the same for agents, with the
   * rotation axes' positions; a UI phrases these instead.
   */
  motions: Schema.optionalKey(Schema.Array(FreeMotionSchema)),
  /** The one command that fixes it as it stands, when there is one; `fix` shows it too. */
  command: Schema.optionalKey(SuggestedFixSchema),
  /**
   * NoSupports and NoLoads: the targets the app's Fixtures and External Loads Advisors suggest
   * (selectors, in pick order), the same `suggestTargets` the advisors read.
   */
  suggestTargets: Schema.optionalKey(Schema.Array(Schema.String)),
}).annotate({ identifier: "Problem" })
export type Problem = typeof ProblemSchema.Type

// ---------------------------------------------------------------------------------------------
// Re-matching after a geometry change

export const TargetRefSchema = Schema.Union([
  Schema.Struct({ selection: Schema.String }),
  Schema.Struct({ item: ItemIdSchema }),
])
export type TargetRef = typeof TargetRefSchema.Type

export const RematchReportSchema = Schema.Struct({
  matched: Schema.Array(
    Schema.Struct({
      target: TargetRefSchema,
      from: Schema.Array(FaceIdSchema),
      to: Schema.Array(FaceIdSchema),
      /** Lowest per-face similarity, 0..1; 1 is an exact fingerprint match. */
      score: Schema.Finite,
      note: Schema.optionalKey(Schema.String),
    }),
  ),
  ambiguous: Schema.Array(
    Schema.Struct({
      target: TargetRefSchema,
      from: Schema.Array(FaceIdSchema),
      candidates: Schema.Array(
        Schema.Struct({ faces: Schema.Array(FaceIdSchema), score: Schema.Finite }),
      ),
    }),
  ),
  lost: Schema.Array(Schema.Struct({ target: TargetRefSchema, from: Schema.Array(FaceIdSchema) })),
}).annotate({ identifier: "RematchReport" })
export type RematchReport = typeof RematchReportSchema.Type

// ---------------------------------------------------------------------------------------------
// Geometry query results

export const GeometryMatchSchema = Schema.Struct({
  name: Schema.String,
  kind: Schema.String,
  faces: Schema.Array(FaceIdSchema),
  area: Schema.Finite,
  centroid: Vec3Schema,
  normal: Schema.optionalKey(Vec3Schema),
  diameter: Schema.optionalKey(Schema.Finite),
  axis: Schema.optionalKey(AxisSchema),
  /** Distance from the query's `near` point, when given. */
  distance: Schema.optionalKey(Schema.Finite),
})
export type GeometryMatch = typeof GeometryMatchSchema.Type

export const GeometryQueryResultSchema = Schema.Struct({
  matches: Schema.Array(GeometryMatchSchema),
  namedSets: Schema.Array(Schema.Struct({ name: Schema.String, members: Schema.Finite })),
})
export type GeometryQueryResult = typeof GeometryQueryResultSchema.Type

// ---------------------------------------------------------------------------------------------
// Results

/**
 * "solver": warnings CalculiX printed in a run it otherwise finished. A warning never leaves the
 * numbers plain "trusted": the check warns, naming each warning in words.
 */
export const QUALITY_CHECK_IDS = [
  "equilibrium",
  "mesh",
  "singularity",
  "convergence",
  "rigidBody",
  "solver",
  // Thermal: heat in equals heat out (the thermal analogue of equilibrium).
  "heatBalance",
  // Frequency: as many modes found as asked for; near-zero modes of a free part counted and skipped.
  "modesFound",
  "rigidModes",
] as const
export type QualityCheckId = (typeof QUALITY_CHECK_IDS)[number]

const QualityCheckSchema = Schema.Struct({
  id: Schema.Literals(QUALITY_CHECK_IDS),
  status: Schema.Literals(["pass", "warn", "fail"]),
  /** For people: plain words, no command names or JSON. */
  message: Schema.String,
  value: Schema.optionalKey(Schema.Finite),
  /** The command that acts on a warning or failure, for agents. */
  fix: Schema.optionalKey(SuggestedFixSchema),
})

/** A value of a result field and where on the part it occurs. */
export const ResultLocationSchema = Schema.Struct({
  value: Schema.Finite,
  at: Vec3Schema,
  /** The place in words, e.g. "the top of the base, next to the left hole". */
  region: Schema.String,
}).annotate({ identifier: "ResultLocation" })
export type ResultLocation = typeof ResultLocationSchema.Type

/**
 * Where the part is weakest: the surface node with the lowest trusted safety factor, which for
 * one isotropic material is also the trusted von Mises peak. It lies outside every excluded
 * singular region (the hatched peak is a singularity's, said in `singularities`). The verdict,
 * the Max and Min callouts, "Show weakest spot", agents' replies and the report all read it.
 */
export const GoverningPointSchema = Schema.Struct({
  at: Vec3Schema,
  /** The place in words, e.g. "the underside of the base, next to the left hole". */
  region: Schema.String,
  /** The faces it lies on, nearest first: what the app highlights. */
  faces: Schema.NonEmptyArray(FaceIdSchema),
}).annotate({ identifier: "GoverningPoint" })
export type GoverningPoint = typeof GoverningPointSchema.Type

/** The quality block is part of the type, not optional: no API returns numbers without it. */
/**
 * The verdict outcomes, one verb each in the headline:
 * - "holds" (Holds): every criterion set is met. pass = true.
 * - "fails" (Fails): at least one criterion set is not met. pass = false.
 * - "yields" (Yields): the trusted safety factor is below 1 (stress above yield), whether or not
 *   a target is set; failing criteria are named as for "fails". pass = false.
 * - "unchecked" (no verb): no criterion could be judged (none set, or no safety factor). pass = null.
 * - "refused" (no verb): the run produced no trusted numbers (status "refused"). pass = null.
 * - "buckles" (Buckles): the first buckling load factor is below 1, so the part buckles under
 *   the load as given. pass = false.
 */
export const VERDICT_OUTCOMES = [
  "holds",
  "fails",
  "yields",
  "buckles",
  "unchecked",
  "refused",
] as const
export type VerdictOutcome = (typeof VERDICT_OUTCOMES)[number]

/** What every summary has, whatever the analysis type: the verdict, the checks, the mesh, units. */
const summaryCommon = <K extends AnalysisType>(analysis: K) => ({
  /** Which analysis produced it: the tag of the summary union. */
  analysis: Schema.Literal(analysis),
  status: Schema.Literals(["ok", "warning", "refused"]),
  verdict: Schema.Struct({
    /** What the numbers say against the criteria; `pass` follows from it (see VERDICT_OUTCOMES). */
    outcome: Schema.Literals(VERDICT_OUTCOMES),
    /**
     * One sentence opened by the outcome's verb ("Fails: …", "Holds: …", "Yields: …") that names
     * every failing criterion, worst first; for "unchecked" it says why there is no verdict.
     */
    headline: Schema.String,
    /** One short sentence: where the part is weakest (or why there are no numbers). */
    detail: Schema.String,
    pass: Schema.NullOr(Schema.Boolean),
    /**
     * Short sentences that qualify the verdict and are not said elsewhere in the summary, e.g.
     * the printed-material warning or how to set a pass/fail target. Singularities explain
     * themselves in `singularities`; failed checks in `quality`.
     */
    notes: Schema.Array(Schema.String),
    /** The command that acts on the notes (e.g. setting a target), for agents. */
    fix: Schema.optionalKey(SuggestedFixSchema),
  }),
  quality: Schema.Struct({
    badge: Schema.Literals(["green", "amber", "red"]),
    checks: Schema.Array(QualityCheckSchema),
  }),
  mesh: Schema.Struct({ nodes: Schema.Finite, elements: Schema.Finite, size: Schema.Finite }),
  units: Schema.Struct({
    length: Schema.Literal("mm"),
    force: Schema.Literal("N"),
    stress: Schema.Literal("MPa"),
  }),
})

/** A place on the part, in coordinates and in words. */
const PlaceSchema = Schema.Struct({ at: Vec3Schema, region: Schema.String })

/** A linear static solve's own numbers: peaks, reactions, the applied total and singularities. */
const STATIC_RESULTS = {
  peaks: Schema.Struct({
    /** Where the part is weakest; null exactly when `vonMises.value` is (no trusted stress). */
    governing: Schema.NullOr(GoverningPointSchema),
    /**
     * Peak von Mises over trusted nodes (excluded singular regions left out), at `governing`;
     * null when there is none (refused run, or every hot spot is a singularity). `trusted: false`
     * means the value did not converge when the mesh was refined, so treat it as approximate.
     */
    vonMises: Schema.Struct({
      value: Schema.NullOr(Schema.Finite),
      unit: Schema.Literal("MPa"),
      trusted: Schema.Boolean,
      /** Lowest trusted von Mises on the surface (the legend's Min marker); null when refused. */
      min: Schema.NullOr(ResultLocationSchema),
    }),
    /** Largest displacement magnitude; null when the run was refused. */
    displacement: Schema.Struct({
      value: Schema.NullOr(Schema.Finite),
      unit: Schema.Literal("mm"),
      at: Vec3Schema,
      region: Schema.String,
      /** Smallest displacement magnitude on the surface (the Min marker); null when refused. */
      min: Schema.NullOr(ResultLocationSchema),
    }),
    /** The lowest trusted safety factor, at `governing`. */
    safetyFactor: Schema.Struct({
      min: Schema.NullOr(Schema.Finite),
      target: Schema.NullOr(Schema.Finite),
    }),
  }).check(
    Schema.makeFilter(
      (p) =>
        (p.governing === null) === (p.vonMises.value === null) ||
        "peaks.governing and peaks.vonMises.value are both set or both null: the peak is where the part is weakest.",
    ),
  ),
  reactions: Schema.Array(
    Schema.Struct({
      itemId: Schema.String,
      name: Schema.String,
      force: Vec3Schema,
      magnitude: Schema.Finite,
    }),
  ),
  appliedTotal: Vec3Schema,
  singularities: Schema.Array(
    Schema.Struct({
      at: Vec3Schema,
      region: Schema.String,
      edge: Schema.optionalKey(EdgeIdSchema),
      growthPct: Schema.Finite,
      /** One short sentence: why this stress is not a real value. */
      why: Schema.String,
      /** One short sentence: what to do about it, in plain words. */
      advice: Schema.String,
      /** The command that does it, when one can (a local mesh refinement), for agents. */
      fix: Schema.optionalKey(SuggestedFixSchema),
    }),
  ),
  /**
   * What the run was judged against, as it was solved: a result shown after the material or the
   * limit changed still says what its numbers mean. The safety-factor target is
   * `peaks.safetyFactor.target`.
   */
  limits: Schema.Struct({
    /** The material's yield strength, MPa; null when it has none. */
    yield: Schema.NullOr(Schema.Finite),
    /** The displacement limit, mm, as the user wrote it; null when none was set. */
    maxDisplacement: Schema.NullOr(Schema.Struct({ value: Schema.Finite, text: Schema.String })),
  }),
}

export const StaticSummarySchema = Schema.Struct({
  ...summaryCommon("static"),
  ...STATIC_RESULTS,
}).annotate({ identifier: "StaticSummary" })
export type StaticSummary = typeof StaticSummarySchema.Type

const Fraction3Schema = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, z: Schema.Finite })

/** A frequency (modal) solve: its modes, lowest first. Wave 3 fills it in. */
export const ModalSummarySchema = Schema.Struct({
  ...summaryCommon("modal"),
  modes: Schema.Array(
    Schema.Struct({
      n: Schema.Int,
      /** Hz */
      frequency: Schema.Finite,
      /** Effective mass fraction per direction, 0..1. */
      participation: Fraction3Schema,
      /** Where the normalised mode shape moves most. */
      peak: PlaceSchema,
    }),
  ),
  /** Effective mass fraction summed over the modes found. */
  massParticipation: Fraction3Schema,
  /** Modes below 1 Hz in a free or partly held part: counted and skipped, never shown as mode 1. */
  rigidModes: Schema.Int,
}).annotate({ identifier: "ModalSummary" })
export type ModalSummary = typeof ModalSummarySchema.Type

/** A linear buckling solve: load factors on the static loads, sorted by size. Wave 3 fills it in. */
export const BucklingSummarySchema = Schema.Struct({
  ...summaryCommon("buckling"),
  factors: Schema.Array(Schema.Struct({ n: Schema.Int, factor: Schema.Finite, peak: PlaceSchema })),
  /** The first factor times each load, in the load's own unit. */
  criticalLoads: Schema.Array(
    Schema.Struct({ itemId: Schema.String, name: Schema.String, value: Schema.String }),
  ),
  /** The reference load's own stress, for the yield-before-buckling note. */
  preload: Schema.Struct({
    vonMises: ResultLocationSchema,
    safetyFactor: Schema.NullOr(Schema.Finite),
  }),
}).annotate({ identifier: "BucklingSummary" })
export type BucklingSummary = typeof BucklingSummarySchema.Type

const TemperatureRangeSchema = Schema.Struct({
  max: ResultLocationSchema,
  min: ResultLocationSchema,
  unit: Schema.Literal("°C"),
})

/** A steady-state heat transfer solve: the temperature field and heat flux. Wave 3 fills it in. */
export const ThermalSummarySchema = Schema.Struct({
  ...summaryCommon("thermal"),
  temperature: TemperatureRangeSchema,
  heatFlux: Schema.Struct({ max: ResultLocationSchema, unit: Schema.Literal("W/m^2") }),
  /** Heat through each thermal boundary item, W; positive flows into the part. */
  boundaries: Schema.Array(
    Schema.Struct({ itemId: Schema.String, name: Schema.String, heat: Schema.Finite }),
  ),
}).annotate({ identifier: "ThermalSummary" })
export type ThermalSummary = typeof ThermalSummarySchema.Type

/** A heat solve, then a static solve under its temperatures on the same mesh. Wave 3 fills it in. */
export const ThermalStressSummarySchema = Schema.Struct({
  ...summaryCommon("thermalStress"),
  static: Schema.Struct(STATIC_RESULTS),
  temperature: TemperatureRangeSchema,
}).annotate({ identifier: "ThermalStressSummary" })
export type ThermalStressSummary = typeof ThermalStressSummarySchema.Type

/** Each analysis type's summary: one member of the ResultSummary union per type. */
export const SUMMARY_SCHEMAS = {
  static: StaticSummarySchema,
  modal: ModalSummarySchema,
  buckling: BucklingSummarySchema,
  thermal: ThermalSummarySchema,
  thermalStress: ThermalStressSummarySchema,
} as const satisfies { readonly [K in AnalysisType]: Schema.Top }

/**
 * A run's summary, tagged by `analysis`. The common part (status, verdict, quality, mesh, units)
 * has one shape for every type; each member adds its own numbers. Read a type's numbers through
 * a per-type table, never by comparing `analysis` (test/no-kind-switch.test.ts).
 */
export type ResultSummary =
  StaticSummary | ModalSummary | BucklingSummary | ThermalSummary | ThermalStressSummary
/** The JSON form of a summary. */
export type ResultSummaryJson = (typeof SUMMARY_SCHEMAS)[AnalysisType]["Encoded"]
// Typed as a codec, not inferred: the inferred union is too large for the snapshot and RPC types.
export const ResultSummarySchema: Schema.Codec<ResultSummary, ResultSummaryJson> = Schema.Union([
  StaticSummarySchema,
  ModalSummarySchema,
  BucklingSummarySchema,
  ThermalSummarySchema,
  ThermalStressSummarySchema,
]).annotate({ identifier: "ResultSummary" })
export type SummaryOf<K extends AnalysisType> = Extract<ResultSummary, { readonly analysis: K }>

/** One function per analysis type, each taking that type's summary. */
export type SummaryTable<R> = { readonly [K in AnalysisType]: (summary: SummaryOf<K>) => R }

/**
 * Run the table entry for the summary's type. The one place a summary's type is looked at: every
 * per-type behaviour is a table passed here, never a comparison of `analysis`.
 */
export const matchSummary = <R>(summary: ResultSummary, table: SummaryTable<R>): R =>
  (table[summary.analysis] as (s: ResultSummary) => R)(summary)

/** The numbers of a static solve: its peaks, reactions, applied total and singularities. */
export type StaticResults = Pick<
  StaticSummary,
  "peaks" | "reactions" | "appliedTotal" | "singularities" | "limits"
>

const STATIC_RESULTS_OF: SummaryTable<StaticResults | null> = {
  static: (s) => s,
  modal: () => null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: (s) => s.static,
}

/**
 * The static solve inside a summary, for the types that have one (static, thermal stress), else
 * null: what stress and displacement plots, probes and the static report sections read.
 */
export const staticResultsOf = (summary: ResultSummary): StaticResults | null =>
  matchSummary(summary, STATIC_RESULTS_OF)

const STATIC_SUMMARY_OF: SummaryTable<StaticSummary | null> = {
  static: (s) => s,
  modal: () => null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: () => null,
}

/** The summary itself when it is a static study's, else null. */
export const staticSummaryOf = (summary: ResultSummary): StaticSummary | null =>
  matchSummary(summary, STATIC_SUMMARY_OF)

// ---------------------------------------------------------------------------------------------
// Session events and command results

export { RUN_STAGES } from "./progress"
export const JOB_KINDS = ["import", "open", "run", "sweep", "report"] as const
export type JobKind = (typeof JOB_KINDS)[number]
/** How a job ended: its work finished (whatever its answer), failed, or was cancelled. */
export const JOB_OUTCOMES = ["done", "failed", "cancelled"] as const
export type JobOutcome = (typeof JOB_OUTCOMES)[number]
export const STUDY_CHANGE_REASONS = ["undo", "redo", "open"] as const

/** An agent author seen on a live connection to the session, and since when. */
export const ConnectedAgentSchema = Schema.Struct({
  name: Schema.String,
  since: IsoTimestamp,
}).annotate({ identifier: "ConnectedAgent" })
export type ConnectedAgent = typeof ConnectedAgentSchema.Type

/** Whether agents may act, and which are connected. Also the value of agents.pause. */
export const AgentsStateSchema = Schema.Struct({
  paused: Schema.Boolean,
  connected: Schema.Array(ConnectedAgentSchema),
}).annotate({ identifier: "AgentsState" })
export type AgentsState = typeof AgentsStateSchema.Type

export const SessionEventSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("command.applied"), entry: HistoryEntrySchema }),
  /** Run events carry `author`: who started the run or sweep (a person, or an agent by its name). */
  Schema.Struct({
    type: Schema.Literal("run.progress"),
    author: AuthorSchema,
    progress: ProgressSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("run.finished"),
    author: AuthorSchema,
    summary: ResultSummarySchema,
  }),
  Schema.Struct({
    type: Schema.Literal("run.failed"),
    author: AuthorSchema,
    error: LoadpathErrorReplyJsonSchema,
  }),
  /** study.cancel stopped the run or sweep; the study and last results are as before it. */
  Schema.Struct({
    type: Schema.Literal("run.cancelled"),
    author: AuthorSchema,
    kind: Schema.Literals(["run", "sweep"]),
    by: AuthorSchema,
  }),
  /**
   * The session's job (import, open, run, sweep, report) ended and the session is idle: sent after
   * the job's own events (run.finished, geometry.changed, ...) and before its reply, every time.
   * `author` started it.
   */
  Schema.Struct({
    type: Schema.Literal("job.ended"),
    author: AuthorSchema,
    kind: Schema.Literals(JOB_KINDS),
    outcome: Schema.Literals(JOB_OUTCOMES),
  }),
  Schema.Struct({ type: Schema.Literal("geometry.changed") }),
  Schema.Struct({ type: Schema.Literal("selection.rematched"), report: RematchReportSchema }),
  /** The whole study was replaced without a new history entry: refetch the snapshot. */
  Schema.Struct({
    type: Schema.Literal("study.changed"),
    reason: Schema.Literals(STUDY_CHANGE_REASONS),
  }),
  /**
   * Someone only looked: a read command answered (geometry.query, study.check, results.*).
   * `faces` are the faces it involved (empty when none, e.g. a summary, or a spot such as the
   * weakest one), `at` the point, `place` where that is in words ("the weakest spot, the
   * underside of the base"). Nothing changed, so the snapshot is not rebuilt; clients use it to
   * show who is looking where.
   */
  Schema.Struct({
    type: Schema.Literal("command.read"),
    cmd: Schema.Literals(LOOK_COMMANDS),
    author: AuthorSchema,
    faces: Schema.Array(FaceIdSchema),
    at: Schema.optionalKey(Vec3Schema),
    place: Schema.optionalKey(Schema.String),
  }),
  /**
   * view.focus: the app eases its camera to `at` when `camera` is true (false: the user was
   * moving it), and shows `faces` as where `author` is pointing.
   */
  Schema.Struct({
    type: Schema.Literal("view.focus"),
    author: AuthorSchema,
    at: Vec3Schema,
    faces: Schema.Array(FaceIdSchema),
    camera: Schema.Boolean,
  }),
  /** view.set: the app draws its results this way (fields left out stay as they are). */
  Schema.Struct({ type: Schema.Literal("view.set"), author: AuthorSchema, ...VIEW_SETTING_FIELDS }),
  /** view.focus with a view: the app turns to that standard view when `camera` is true. */
  Schema.Struct({
    type: Schema.Literal("view.turn"),
    author: AuthorSchema,
    view: Schema.Literals(APP_VIEWS),
    camera: Schema.Boolean,
  }),
  /** results.probe with pin: the app places a probe marker at `at` on the current result. */
  Schema.Struct({ type: Schema.Literal("probe.pinned"), author: AuthorSchema, at: Vec3Schema }),
  /** selection.set: the app selects these faces, as if the user had picked them. */
  Schema.Struct({
    type: Schema.Literal("selection.set"),
    author: AuthorSchema,
    faces: Schema.Array(FaceIdSchema),
  }),
  /** report.export with `show: true`: the app opens its report view on the report just written. */
  Schema.Struct({
    type: Schema.Literal("report.show"),
    author: AuthorSchema,
    path: Schema.String,
    format: Schema.Literals(REPORT_FORMATS),
  }),
  /** A person paused or resumed agents (agents.pause). */
  Schema.Struct({
    type: Schema.Literal("agents.paused"),
    paused: Schema.Boolean,
    by: AuthorSchema,
  }),
  /** The agents connected to the session changed (one connected, or its connection closed). */
  Schema.Struct({
    type: Schema.Literal("agents.connected"),
    connected: Schema.Array(ConnectedAgentSchema),
  }),
]).annotate({ identifier: "SessionEvent" })
export type SessionEvent = typeof SessionEventSchema.Type

export type CommandResult<A = unknown> =
  | { readonly ok: true; readonly value: A; readonly events: readonly SessionEvent[] }
  | { readonly ok: false; readonly error: LoadpathErrorReply }

export const CommandResultSchema = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    value: Schema.Unknown,
    events: Schema.Array(SessionEventSchema),
  }),
  Schema.Struct({ ok: Schema.Literal(false), error: LoadpathErrorReplyJsonSchema }),
]).annotate({ identifier: "CommandResult" })

/** A command result as a Result: its value, or its error back as a LoadpathError class. */
export const outcomeOf = <A>(result: CommandResult<A>): Result.Result<A, LoadpathError> =>
  result.ok ? Result.succeed(result.value) : Result.fail(errorFromReply(result.error))
