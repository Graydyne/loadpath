import { Schema } from "effect"
import { MutatingCommandSchema } from "./commands"
import { type LoadpathErrorReply, LoadpathErrorSchema } from "./errors"
import { AxisSchema, EdgeIdSchema, FaceIdSchema, ItemIdSchema, Vec3Schema } from "./geometry"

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
  "NoGeometry",
  "NoMaterial",
  "NoSupports",
  "NoLoads",
  "UnderConstrained",
  "FreeBody",
  "SelectorUnresolved",
  "SuspiciousMagnitude",
  "LoadOnSupportedFace",
  // A support or bearing load on faces of the wrong shape; the same codes support.add fails with.
  "SlidingNeedsPlane",
  "TargetNotCylindrical",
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
] as const
export type QualityCheckId = (typeof QUALITY_CHECK_IDS)[number]

/**
 * A setup command that acts on a summary's advice, as JSON (e.g. {"cmd": "mesh.set", "size":
 * "fine"}). Human sentences (messages, notes, advice) never name commands; agents read this field
 * (the MCP formatter prints it), people read the sentence. Matches how errors carry a fix.
 */
export const SuggestedFixSchema = Schema.toEncoded(MutatingCommandSchema).annotate({
  identifier: "SuggestedFix",
})
export type SuggestedFix = typeof SuggestedFixSchema.Type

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
  /** The place in words, e.g. "the top of the base, next to hole1". */
  region: Schema.String,
}).annotate({ identifier: "ResultLocation" })
export type ResultLocation = typeof ResultLocationSchema.Type

/** The quality block is part of the type, not optional: no API returns numbers without it. */
/**
 * The verdict outcomes, one verb each in the headline:
 * - "holds" (Holds): every criterion set is met. pass = true.
 * - "fails" (Fails): at least one criterion set is not met. pass = false.
 * - "yields" (Yields): the trusted safety factor is below 1 (stress above yield), whether or not
 *   a target is set; failing criteria are named as for "fails". pass = false.
 * - "unchecked" (no verb): no criterion could be judged (none set, or no safety factor). pass = null.
 * - "refused" (no verb): the run produced no trusted numbers (status "refused"). pass = null.
 */
export const VERDICT_OUTCOMES = ["holds", "fails", "yields", "unchecked", "refused"] as const
export type VerdictOutcome = (typeof VERDICT_OUTCOMES)[number]

export const ResultSummarySchema = Schema.Struct({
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
  peaks: Schema.Struct({
    /**
     * Peak von Mises over trusted nodes (excluded singular regions left out); null when there is
     * none (refused run, or every hot spot is a singularity). `trusted: false` means the value
     * did not converge when the mesh was refined, so treat it as approximate.
     */
    vonMises: Schema.Struct({
      value: Schema.NullOr(Schema.Finite),
      unit: Schema.Literal("MPa"),
      at: Vec3Schema,
      region: Schema.String,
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
    safetyFactor: Schema.Struct({
      min: Schema.NullOr(Schema.Finite),
      target: Schema.NullOr(Schema.Finite),
      at: Vec3Schema,
    }),
  }),
  reactions: Schema.Array(
    Schema.Struct({
      itemId: Schema.String,
      name: Schema.String,
      force: Vec3Schema,
      magnitude: Schema.Finite,
    }),
  ),
  appliedTotal: Vec3Schema,
  mesh: Schema.Struct({ nodes: Schema.Finite, elements: Schema.Finite, size: Schema.Finite }),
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
  units: Schema.Struct({
    length: Schema.Literal("mm"),
    force: Schema.Literal("N"),
    stress: Schema.Literal("MPa"),
  }),
}).annotate({ identifier: "ResultSummary" })
export type ResultSummary = typeof ResultSummarySchema.Type

// ---------------------------------------------------------------------------------------------
// Session events and command results

export const RUN_STAGES = ["meshing", "solving", "checking-singularities", "post"] as const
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

/** Commands that only look at the study; each answer is announced as a command.read event. */
export const LOOK_COMMANDS = [
  "geometry.query",
  "study.check",
  "results.summary",
  "results.probe",
  "results.render",
] as const
export type LookCommandName = (typeof LOOK_COMMANDS)[number]

export const SessionEventSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("command.applied"), entry: HistoryEntrySchema }),
  Schema.Struct({
    type: Schema.Literal("run.progress"),
    stage: Schema.Literals(RUN_STAGES),
    pct: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  }),
  Schema.Struct({ type: Schema.Literal("run.finished"), summary: ResultSummarySchema }),
  Schema.Struct({ type: Schema.Literal("run.failed"), error: LoadpathErrorSchema }),
  /** study.cancel stopped the run or sweep; the study and last results are as before it. */
  Schema.Struct({
    type: Schema.Literal("run.cancelled"),
    kind: Schema.Literals(["run", "sweep"]),
    by: AuthorSchema,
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
   * `faces` are the faces it involved (empty when none, e.g. a summary), `at` the probed point.
   * Nothing changed, so the snapshot is not rebuilt; clients use it to show who is looking where.
   */
  Schema.Struct({
    type: Schema.Literal("command.read"),
    cmd: Schema.Literals(LOOK_COMMANDS),
    author: AuthorSchema,
    faces: Schema.Array(FaceIdSchema),
    at: Schema.optionalKey(Vec3Schema),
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
  Schema.Struct({ ok: Schema.Literal(false), error: LoadpathErrorSchema }),
]).annotate({ identifier: "CommandResult" })
