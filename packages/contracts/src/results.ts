import { Effect, Result, Schema } from "effect"
import type { AnalysisType } from "./analysis"
import { STRESS_MEASURES } from "./analysis/fatigue"
import { DesignStandingSchema } from "./candidates"
import { LOOK_COMMANDS } from "./catalog"
import { CONTACT_KINDS } from "./commands/contact"
import {
  APP_VIEWS,
  MarkupIdSchema,
  MutatingCommandSchema,
  PROPOSAL_STATES,
  ProposalIdSchema,
  REPORT_FORMATS,
  TargetRefSchema,
  VIEW_SHOWN_FIELDS,
} from "./commands"
import {
  type LoadpathError,
  type LoadpathErrorReply,
  LoadpathErrorReplyJsonSchema,
  errorFromReply,
} from "./errors"
import { AxisSchema, EdgeIdSchema, FaceIdSchema, ItemIdSchema, Vec3Schema } from "./geometry"
import { BOLT_GRADES, BOLT_SIZES } from "./bolts"
import { CONNECTOR_KINDS } from "./commands/connector"
import { THERMAL_KINDS } from "./commands/thermal"
import { MeshStudySchema } from "./mesh-study"
import { MissedSchema } from "./criterion-ranking"
import { KeptMotionSchema } from "./motion"
import { PlasticLimitSchema } from "./plastic-limit"
import { ProgressSchema } from "./progress"
import { StandardsStampSchema } from "./standards"
import { RunInfoSchema, runChangeSentence } from "./toolchain"

// ---------------------------------------------------------------------------------------------
// Authors and history

/**
 * Who made a change. "human": a person, in the Loadpath window. "agent": an AI agent, over the
 * agent port or MCP. "script": the command line, whoever or whatever ran it. Which one it is comes
 * from how the author is connected, never from what a client says. A rule asks `isPerson`, so a
 * kind added later is refused what only a person may do.
 */
export const AuthorSchema = Schema.Struct({
  kind: Schema.Literals(["human", "agent", "script"]),
  name: Schema.NonEmptyString,
}).annotate({ identifier: "Author" })
export type Author = typeof AuthorSchema.Type

/** A person: the only author who can approve, so the only one `approvedBy` can hold. */
export const PersonSchema = Schema.Struct({
  kind: Schema.Literal("human"),
  name: Schema.NonEmptyString,
}).annotate({ identifier: "Person" })
export type Person = typeof PersonSchema.Type

export const isPerson = (author: Author): author is Person => author.kind === "human"

/** Who an unnamed script's changes are credited to. */
export const COMMAND_LINE = "command line"

/**
 * An author's name wherever it stands without its kind. A script's says it is one ("Maya (script)"),
 * so the name someone gave a script never reads as that person's own act.
 */
export const authorName = ({ kind, name }: Author): string =>
  kind === "script" && name !== COMMAND_LINE ? `${name} (script)` : name

/** What a client of the agent port may call itself: nothing it can send is a person. */
export const AgentPortAuthorSchema = Schema.Struct({
  kind: Schema.Literals(["agent", "script"]),
  // The app calls the person at the window "You": as an agent's name, it would read as theirs.
  name: Schema.NonEmptyString.check(
    Schema.makeFilter((s) => !/^\s*you\s*$/i.test(s) || 'must not be "You"'),
  ),
}).annotate({ identifier: "AgentPortAuthor" })
export type AgentPortAuthor = typeof AgentPortAuthorSchema.Type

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
   * name values the change replaced): "Updated the force on the top of the base: 500 N → 750 N". Never a face id.
   * Absent only in study files written before sentences were recorded.
   */
  sentence: Schema.optionalKey(Schema.String),
  /** The person who accepted the change when an agent proposed it (proposal.accept). */
  approvedBy: Schema.optionalKey(PersonSchema),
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
  // A custom material value outside what its kind of material has, or (saved before the
  // command refused it) what any solid has; a part far outside 1 mm to 20 m (spec 51).
  "SuspiciousMaterial",
  "SuspiciousPartSize",
  "LoadOnSupportedFace",
  // A load whose line of action runs straight into a held hole across its axis.
  "LoadIntoSupport",
  // A support or bearing load on faces of the wrong shape, or a bearing load pushing along its
  // hole; the same codes support.add and load.add fail with.
  "SlidingNeedsPlane",
  "TargetNotCylindrical",
  "BearingAlongAxis",
  "BearingFacesMissLoad",
  // A patch that leaves its face, or is not on one flat face; support.add and load.add fail
  // with the same codes.
  "PatchOffFace",
  "PatchNeedsFlatFace",
  // A load's direction taken from the part ("normal to", "along") whose faces have no such
  // direction; the same codes load.add fails with.
  "DirectionNotPlanar",
  "DirectionNoAxis",
  // The mesh the study asks for would not fit in this computer's memory; mesh.generate and
  // study.run refuse it before meshing with the MeshTooLarge error.
  "MeshTooLarge",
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
  // Declared ahead of their builds (docs/specs/*/00); each feature lane raises its own.
  // An item of a kind this build cannot solve (from a file written by a newer build).
  "KindNotAvailable",
  // Loads and fixtures (docs/specs/loads-elements-results).
  "NoAxis",
  "RemoteNoRotation",
  "ComponentsNothingHeld",
  "SymmetryNotPlanar",
  "SymmetryMissesPart",
  "SymmetryNotOnBoundary",
  "ElasticNoNormal",
  "MassWithoutBodyLoad",
  "SymmetryAvailable",
  "SpeedOverspeed",
  "ShellThicknessMissing",
  "ShellNotThin",
  "BeamSectionInvalid",
  "BeamNoOrientation",
  "TrussMechanism",
  // Bodies, connections and connectors (docs/specs/assemblies).
  "ConnectionProposed",
  "ConnectionUnconfirmed",
  "ConnectionsUnchecked",
  "BodiesOverlap",
  "NoInterface",
  "TieGapTooLarge",
  "ContactUnheldBody",
  // A contact pair with no friction coefficient: solved frictionless, never a guessed one.
  "FrictionNotGiven",
  // A bolt clamping faces in contact with no preload: it carries nothing until they part.
  "PreloadNotGiven",
  // A study with plasticity whose material has no true stress-strain curve: refused, never guessed.
  "PlasticCurveMissing",
  "ConnectorOnSupportedFace",
  "HolesNotCoaxial",
  // A connector its faces cannot carry now: a bolt larger than its holes, a head off its face.
  "ConnectorMisfit",
  "NoBodyMaterial",
  "LoadOnInterface",
  // Heat and fatigue (docs/specs/study-types).
  "NoHeatPath",
  // A study type that needs heat boundaries (or a temperature) has none.
  "NoThermal",
  "ThermalConflict",
  "NoConductivity",
  "NoExpansion",
  "NoSpecificHeat",
  "NoFatigueData",
  // A fatigue study with neither a required life nor a load spectrum: its life cannot be judged.
  "NoFatigueCycles",
  // A fatigue study over bodies of different materials: this build judges one material.
  "FatigueMaterialsDiffer",
  // Company standards (loadpath.standards.json): the file has an error, so none apply; a target
  // below the company's minimum; a material it does not allow; a mesh coarser than it allows.
  "StandardsFileInvalid",
  "BelowCompanyMinimum",
  "MaterialNotAllowed",
  "MeshCoarserThanStandard",
] as const
export type ProblemCode = (typeof PROBLEM_CODES)[number]

const PrincipalAxis = Schema.NullOr(Schema.Literals(["X", "Y", "Z"]))

/**
 * A rigid-body motion the supports leave free, for clients to phrase and draw: slide along or turn
 * about an axis. `axis` names a principal axis (null when it is not one); `vector` is the exact
 * direction, and a turn also says where its axis passes.
 */
export const FreeMotionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("slide"),
    axis: PrincipalAxis,
    /** The unit direction it slides along. */
    vector: Vec3Schema,
  }),
  Schema.Struct({
    kind: Schema.Literal("turn"),
    axis: PrincipalAxis,
    /** The unit axis it turns about. */
    vector: Vec3Schema,
    /** A point that axis passes through (mm). */
    through: Vec3Schema,
  }),
]).annotate({ identifier: "FreeMotion" })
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
  /** Waits for selection.confirm: the best guess is the first candidate. */
  ambiguous: Schema.Array(
    Schema.Struct({
      target: TargetRefSchema,
      from: Schema.Array(FaceIdSchema),
      candidates: Schema.Array(
        Schema.Struct({ faces: Schema.Array(FaceIdSchema), score: Schema.Finite }),
      ),
      /** What it was on, in words ("the right hole in the base"). */
      was: Schema.String,
    }),
  ),
  lost: Schema.Array(
    Schema.Struct({
      target: TargetRefSchema,
      from: Schema.Array(FaceIdSchema),
      was: Schema.String,
    }),
  ),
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
  /** What people call it: "the bolt hole at 2 o'clock around the large bore". */
  words: Schema.optionalKey(Schema.String),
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
  // Declared ahead of their builds (docs/specs/*/00); each reports pass until its spec fills it.
  // Frequency and buckling: the mode is a global shape, not a local artefact; mass captured.
  "modeShape",
  "massParticipation",
  // Transient thermal: the time step resolves the heating.
  "timeStep",
  // Fatigue: notch sensitivity applied where the peak sits in a notch.
  "notch",
  // Shells and beams: the idealised model suits this part's proportions.
  "idealisation",
  // Assemblies: ties connect every face; each body balances; contact closes; connectors carry.
  "ties",
  "bodyBalance",
  "contact",
  "connectors",
  // Preloaded bolts: each reached its preload when tightened, and kept it locked after.
  "preload",
  // Static, on demand (study.converge): the verdict's numbers on three meshes. Absent until run.
  "meshIndependence",
  // Company standards: a check the standards file requires (a mesh-convergence study) is missing.
  "standard",
  // Nonlinear static (PRD H10): every increment converged and the whole load was applied; the
  // answer held when the largest increment was halved; plastic strain stayed within the curve's
  // data; and a linear run that turned far is flagged for large deformation.
  "increments",
  "incrementSize",
  "curveRange",
  "rotation",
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
  /** The body it is in, by handle ("body2"), for an assembly; absent for a single part. */
  body: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "GoverningPoint" })
export type GoverningPoint = typeof GoverningPointSchema.Type

/** The quality block is part of the type, not optional: no API returns numbers without it. */
/**
 * The verdict outcomes, one verb each in the headline:
 * - "holds" (Holds): every criterion set is met. pass = true.
 * - "fails" (Fails): at least one criterion set is not met. pass = false.
 * - "yields" (Yields): the trusted safety factor is below 1 (stress above yield), whether or not
 *   a target is set; failing criteria are named as for "fails". pass = false.
 * - "yieldsLocally" (Yields locally): a run with plasticity in which the material yields, but its
 *   trusted plastic strain stays within the limit and every other criterion set is met: the part
 *   springs back with a permanent set the headline states. pass = true.
 * - "unchecked" (no verb): no criterion could be judged (none set, no safety factor, or the part
 *   moves further than a linear analysis can follow). pass = null.
 * - "refused" (no verb): the run produced no trusted numbers (status "refused"). pass = null.
 * - "buckles" (Buckles): the first buckling load factor is below 1, so the part buckles under
 *   the load as given. pass = false.
 * - "belowStandard" (Holds, below company standard): every criterion set is met (a part that yields
 *   locally within its limit included), but the study
 *   departs from the company standards in force (a target below their minimum, a material they
 *   do not allow, a coarser mesh, less trust than they require). pass = false.
 */
export const VERDICT_OUTCOMES = [
  "holds",
  "belowStandard",
  "fails",
  "yields",
  "yieldsLocally",
  "buckles",
  "unchecked",
  "refused",
] as const
export type VerdictOutcome = (typeof VERDICT_OUTCOMES)[number]

/** One run as a comparison names it: when it finished, its verdict and its peak numbers. */
export const RunBriefSchema = Schema.Struct({
  finishedAt: Schema.String,
  outcome: Schema.Literals(VERDICT_OUTCOMES),
  headline: Schema.String,
  /** Lowest trusted safety factor; null without a yield strength or trusted stress. */
  safetyFactor: Schema.NullOr(Schema.Finite),
  /** Trusted peak von Mises, MPa; null when there is none. */
  vonMises: Schema.NullOr(Schema.Finite),
  /** Peak displacement magnitude, mm; null when the run was refused. */
  displacement: Schema.NullOr(Schema.Finite),
  nodes: Schema.Finite,
  elements: Schema.Finite,
}).annotate({ identifier: "RunBrief" })
export type RunBrief = typeof RunBriefSchema.Type

export const COMPARED_QUANTITIES = ["safetyFactor", "vonMises", "displacement"] as const
export type ComparedQuantity = (typeof COMPARED_QUANTITIES)[number]

/**
 * The last run against the one before it (results.compare, and results.summary's `compared`).
 * `changes` has one entry per number both runs have; `differenceUnavailable` says in plain words
 * why no difference plot can be drawn (null when it can: the same mesh).
 */
export const RunComparisonSchema = Schema.Struct({
  previous: RunBriefSchema,
  current: RunBriefSchema,
  changes: Schema.Array(
    Schema.Struct({
      quantity: Schema.Literals(COMPARED_QUANTITIES),
      from: Schema.Finite,
      to: Schema.Finite,
      /** (to − from) / |from| × 100; null when `from` is 0. */
      changePct: Schema.NullOr(Schema.Finite),
      /** "safety factor 1.4 → 2.1 (+50%)" */
      text: Schema.String,
    }),
  ),
  /** Every change in one sentence, verdicts first: what a person or agent reads. */
  sentence: Schema.String,
  /** True when both runs solved the same setup (only the toolchain or nothing changed). */
  sameSetup: Schema.Boolean,
  /** True when both runs have the same mesh, node for node: a difference plot can be drawn. */
  sameMesh: Schema.Boolean,
  differenceUnavailable: Schema.NullOr(Schema.String),
}).annotate({ identifier: "RunComparison" })
export type RunComparison = typeof RunComparisonSchema.Type

/**
 * One run as the verdict diff reads it (design-diff.ts): what was judged, where the part was
 * weakest, its mass and how far its numbers can be trusted, and which part and setup it solved.
 * Kept for the last runs beside the study (`<study>.loadpath.results/follow.json`), so a diff
 * outlives a reopen.
 */
export const RunRecordSchema = Schema.Struct({
  finishedAt: Schema.String,
  outcome: Schema.Literals(VERDICT_OUTCOMES),
  /** Lowest trusted safety factor; null without a yield strength or trusted stress. */
  safetyFactor: Schema.NullOr(Schema.Finite),
  /** The target safety factor the run was judged against; null when none was set. */
  target: Schema.NullOr(Schema.Finite),
  /** Peak displacement magnitude, mm; null when the run has none. */
  displacement: Schema.NullOr(Schema.Finite),
  /** The displacement limit the run was judged against, mm; null when none was set. */
  displacementLimit: Schema.NullOr(Schema.Finite),
  /** Where the part was weakest, in place words ("the front hole in the base"); null without one. */
  weakest: Schema.NullOr(Schema.String),
  /** The body it is in, in words ("the steel strip"), on a part of several bodies. */
  body: Schema.optionalKey(Schema.String),
  /** The part's mass, kg, from its volume and the material's density. */
  massKg: Schema.NullOr(Schema.Finite),
  /** The quality badge: green trusted, amber trusted with caveats, red not trusted. */
  trust: Schema.Literals(["green", "amber", "red"]),
  /** The part's file name and its contents' sha256. */
  part: Schema.NullOr(Schema.Struct({ file: Schema.String, sha256: Schema.String })),
  /** How each pair of bodies was joined, in words ("bonded", "apart"), on a part of several bodies. */
  connections: Schema.optionalKey(
    Schema.Array(Schema.Struct({ between: Schema.String, kind: Schema.String })),
  ),
  /** A key of the setup the run solved: equal for two runs of the same setup. Never shown. */
  setup: Schema.String,
}).annotate({ identifier: "RunRecord" })
export type RunRecord = typeof RunRecordSchema.Type

/**
 * How a run's verdict differs from the run before it, in plain words (`text`, built only by
 * design-diff.ts `verdictDiff`) and as the two runs' records: "Safety factor 2.4 → 1.9 (target
 * 2): now fails. The weakest spot moved from …".
 */
export const VerdictDiffSchema = Schema.Struct({
  text: Schema.String,
  previous: RunRecordSchema,
  current: RunRecordSchema,
  /** The two runs solved different versions of the part's file. */
  partChanged: Schema.Boolean,
  /** The verdict's outcome changed (holds → fails). */
  outcomeChanged: Schema.Boolean,
  /** The weakest spot is somewhere else now. */
  weakestMoved: Schema.Boolean,
}).annotate({ identifier: "VerdictDiff" })
export type VerdictDiff = typeof VerdictDiffSchema.Type

/**
 * The company standards a result was judged against, and where the study departs from them.
 * `before` is the verdict and trust before the standards were applied, so judging again (after a
 * mesh study, say) starts from the solver's own words. "error": a standards file was found but
 * could not be read, so built-in defaults applied.
 */
export const SummaryStandardsSchema = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("applied"),
    stamp: StandardsStampSchema,
    /** Each departure from the standards in one plain sentence; empty when there is none. */
    deviations: Schema.Array(Schema.String),
    /** Those of them that keep the result from passing, whatever its targets. */
    blocking: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
    before: Schema.Struct({
      status: Schema.Literals(["ok", "warning", "refused"]),
      outcome: Schema.Literals(VERDICT_OUTCOMES),
      headline: Schema.String,
      pass: Schema.NullOr(Schema.Boolean),
      notes: Schema.Array(Schema.String),
      badge: Schema.Literals(["green", "amber", "red"]),
    }),
  }),
  Schema.Struct({ state: Schema.Literal("error"), message: Schema.String }),
]).annotate({ identifier: "SummaryStandards" })
export type SummaryStandards = typeof SummaryStandardsSchema.Type

const VerdictSchema = Schema.Struct({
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
  /** How far the part moves, as judged: past what the analysis can follow, nothing passes. */
  motion: KeptMotionSchema,
  /** The criteria it fails on; empty when it does not fail, or fails whatever they are set to. */
  missed: MissedSchema,
  /**
   * Short sentences that qualify the verdict and are not said elsewhere in the summary, e.g.
   * the printed-material warning or how to set a pass/fail target. Singularities explain
   * themselves in `singularities`; failed checks in `quality`.
   */
  notes: Schema.Array(Schema.String),
  /** The command that acts on the notes (e.g. setting a target), for agents. */
  fix: Schema.optionalKey(SuggestedFixSchema),
})

/** What every summary has, whatever the analysis type: the verdict, the checks, the mesh, units. */
const summaryCommon = <K extends AnalysisType>(analysis: K) => ({
  /** Which analysis produced it: the tag of the summary union. */
  analysis: Schema.Literal(analysis),
  status: Schema.Literals(["ok", "warning", "refused"]),
  verdict: VerdictSchema,
  quality: Schema.Struct({
    badge: Schema.Literals(["green", "amber", "red"]),
    checks: Schema.Array(QualityCheckSchema),
  }),
  mesh: Schema.Struct({ nodes: Schema.Finite, elements: Schema.Finite, size: Schema.Finite }),
  /** The tools behind the numbers, and what changed since the last run on another toolchain. */
  run: RunInfoSchema,
  /**
   * Set only by results.summary while the session keeps the run before this one: this run
   * against it. Never stored with the run.
   */
  compared: Schema.optionalKey(RunComparisonSchema),
  /**
   * Set by study.run and results.summary when an earlier run of the study is kept (in memory or
   * beside its file): how this run's verdict differs from it, in plain words. Never stored with
   * the run.
   */
  diff: Schema.optionalKey(VerdictDiffSchema),
  /**
   * Set by study.run and results.summary while the study has a goal and this run is one of its
   * candidates: where the run stands against the best, in plain words. Never stored with the run.
   */
  design: Schema.optionalKey(DesignStandingSchema),
  /** The company standards this result was judged against; absent when none were found. */
  standards: Schema.optionalKey(SummaryStandardsSchema),
  units: Schema.Struct({
    length: Schema.Literal("mm"),
    force: Schema.Literal("N"),
    stress: Schema.Literal("MPa"),
  }),
})

/**
 * What one connector carried (assemblies specs 07 and 08): one row per spring, rigid link and bolt
 * (a bolt item over a pattern of holes has a row per stack). Forces are what the connector applies
 * to the body at its second end (a spring's `to`, a bolt's nut), moments about the connector's
 * centre.
 */
export const ConnectorRowSchema = Schema.Struct({
  itemId: Schema.String,
  /** The row in words: "Spring-1", "Bolts ×4, the bolt through the top-left holes". */
  name: Schema.String,
  kind: Schema.Literals(CONNECTOR_KINDS),
  /** Where it is (the bolt's head point, a spring's centre). */
  at: Vec3Schema,
  force: Vec3Schema,
  moment: Vec3Schema,
  /** N, positive in tension (a spring stretched, a bolt pulled). */
  axial: Schema.Finite,
  /** N, magnitude across the axis. */
  shear: Schema.Finite,
  /** N·mm, the larger end's bending moment; 0 for a spring and a rigid link. */
  bending: Schema.Finite,
  /** N·mm about the axis; reported, never judged. */
  torsion: Schema.Finite,
  /** mm, springs and bolts: how far it stretched between its ends (negative: shortened). */
  stretch: Schema.NullOr(Schema.Finite),
  /** Bolts: limit over the bolt's stress; null when the bolt is not judged (in compression). */
  safetyFactor: Schema.NullOr(Schema.Finite),
  bolt: Schema.optionalKey(
    Schema.Struct({
      size: Schema.Literals(BOLT_SIZES),
      grade: Schema.Literals(BOLT_GRADES),
      /** MPa: axial force over the stress area plus bending over its section modulus. */
      stress: Schema.Finite,
      /** MPa: the class's proof stress (A2-70: its 0.2% stress), what `safetyFactor` is against. */
      limit: Schema.Finite,
      /** The plates are pushed together, so a bolt without preload carries nothing in truth. */
      inCompression: Schema.Boolean,
      /**
       * A preloaded bolt (assemblies spec 09): the preload asked for and the tension it reached
       * when tightened, N; `axial` is its tension after the service load. Absent without preload.
       */
      preload: Schema.optionalKey(Schema.Struct({ target: Schema.Finite, reached: Schema.Finite })),
    }),
  ),
}).annotate({ identifier: "ConnectorRow" })
export type ConnectorRow = typeof ConnectorRowSchema.Type

/** A place on the part, in coordinates and in words. */
const PlaceSchema = Schema.Struct({ at: Vec3Schema, region: Schema.String })

/** A share from 0 to 1. */
const ShareSchema = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/**
 * How a contact pair ended, in the physical sense: pressed together and holding (closed), pressed
 * with some of it at the friction limit or frictionless and pressed (sliding is only said with
 * friction), or apart everywhere (open). Physical, not numerical: an open joint is a valid result.
 */
export const CONTACT_STATES = ["closed", "sliding", "open"] as const
export type ContactState = (typeof CONTACT_STATES)[number]

/** One contact pair's forces and state (assemblies spec 05 §3). */
export const ContactPairResultSchema = Schema.Struct({
  /** The Coulomb coefficient it was solved with; null for frictionless. */
  friction: Schema.NullOr(Schema.Finite),
  state: Schema.Literals(CONTACT_STATES),
  /** N, ≥ 0: the force pressing the two together. */
  normalForce: Schema.Finite,
  /** N: the tangential force across the pair. */
  shearForce: Schema.Finite,
  /** mm² in contact. */
  area: Schema.Finite,
  /** Share of the contact's nodes that are pressed, and of those at the friction limit. */
  closedShare: ShareSchema,
  slidingShare: ShareSchema,
  /** The largest contact pressure, MPa; null when the pair is open. */
  peakPressure: Schema.NullOr(ResultLocationSchema),
  /** How far the faces sink into each other at the deepest point, as a share of the element size. */
  maxOverlap: Schema.Struct({ fraction: Schema.Finite, at: Vec3Schema, region: Schema.String }),
  /** The penalty slope Loadpath derived and wrote, MPa/mm (stated, never a setting). */
  slope: Schema.Finite,
})
export type ContactPairResult = typeof ContactPairResultSchema.Type

export const InterfaceResultSchema = Schema.Struct({
  /** The two bodies in words. */
  between: Schema.Tuple([Schema.String, Schema.String]),
  kind: Schema.Literals(CONTACT_KINDS),
  /**
   * A free pair: how far one body moved into the other after loading, where it is deepest; null
   * when no point passes 1% of an element (spec 04 §7). Null for contact pairs.
   */
  overlap: Schema.NullOr(
    Schema.Struct({ depth: Schema.Finite, at: Vec3Schema, region: Schema.String }),
  ),
  /** A contact pair's forces and state; absent for a free pair. */
  contact: Schema.optionalKey(ContactPairResultSchema),
}).annotate({ identifier: "InterfaceResult" })
export type InterfaceResult = typeof InterfaceResultSchema.Type

/**
 * How a preloaded bolt's clamped faces ended (assemblies spec 09 §7), physical not numerical: still
 * pressed all round the bolt (closed), pressed over less of the bolt's footprint than after
 * tightening (opening), or no longer pressed near the bolt (separated).
 */
export const JOINT_STATES = ["closed", "opening", "separated"] as const
export type JointState = (typeof JOINT_STATES)[number]

/** One interface a preloaded bolt clamps: two faces its stack passes between. */
export const JointResultSchema = Schema.Struct({
  itemId: Schema.String,
  /** The bolt's row name, as in `connectors`. */
  bolt: Schema.String,
  /** The two bodies it clamps, in words. */
  between: Schema.Tuple([Schema.String, Schema.String]),
  /** How the faces are joined: contact can open, bonded cannot in this model. */
  kind: Schema.Literals(["contact", "bonded"]),
  /**
   * N, contact only: the force pressing the faces together near this bolt (its share of the pair,
   * nearer this bolt than any other) after tightening and after the service load; null if bonded.
   */
  clamp: Schema.NullOr(Schema.Struct({ tightened: Schema.Finite, loaded: Schema.Finite })),
  /** Closed, opening or separated; null when bonded (it cannot open in this model). */
  state: Schema.NullOr(Schema.Literals(JOINT_STATES)),
  /**
   * The share of the external tension the bolt took, C = ΔF_bolt / (ΔF_bolt + clamp lost), from
   * the two steps; null when the joint opened, is bonded, or the load barely changed it.
   */
  jointConstant: Schema.NullOr(Schema.Finite),
  /** The textbook C (frustum member stiffness, Shigley ch. 8): a cross-check, never a check. */
  textbookConstant: Schema.Finite,
  /**
   * Contact with friction: the pair's shear over μ times its normal force after the service load;
   * 1 or more means the faces slip. Null when frictionless or bonded.
   */
  slip: Schema.NullOr(Schema.Struct({ friction: Schema.Finite, utilisation: Schema.Finite })),
}).annotate({ identifier: "JointResult" })
export type JointResult = typeof JointResultSchema.Type

export const IncrementsSchema = Schema.Struct({
  /** Converged increments over every step. */
  taken: Schema.Int,
  /** Increments that failed and were tried again smaller. */
  cutbacks: Schema.Int,
  /** `*STEP`s solved, each to its whole load. */
  steps: Schema.Int,
  /** Whether the overlap check stiffened the contact and solved again (spec 05 §7). */
  penaltyRaised: Schema.Boolean,
})

/** A value seen on two runs: the first, and the one that checks it. */
const PairSchema = Schema.Struct({ first: Schema.Finite, second: Schema.Finite })

/**
 * What a nonlinear static run adds (PRD H10): how far the load got, the plastic strain and its
 * limit, what unloading left, and the increment-size check. Strains are fractions (0.004 = 0.4%).
 */
export const NonlinearResultSchema = Schema.Struct({
  plasticity: Schema.Boolean,
  largeDeformation: Schema.Boolean,
  /** The share of the load applied when the solve ended: 1 on a run that gave numbers. */
  reached: ShareSchema,
  /** Plasticity only; null without it. */
  plasticStrain: Schema.NullOr(
    Schema.Struct({
      /**
       * The equivalent plastic strain that governs, over trusted surface nodes, singular spots left
       * out as for stress: the largest against its material's limit (with one limit, the largest).
       * Null when the part stays elastic (or no trusted value is left).
       */
      peak: Schema.NullOr(ResultLocationSchema),
      /** False when the peak moved more than the convergence limit on the refined mesh. */
      trusted: Schema.Boolean,
      /** The governing limit and where it came from: the study's own, else the material's default. */
      limit: PlasticLimitSchema,
      /** The governing curve's last plastic strain; null for a perfectly plastic (one-point) curve. */
      curveEnd: Schema.NullOr(Schema.Finite),
      /** The share of the trusted volume that yielded (plastic strain above zero). */
      yieldedShare: ShareSchema,
    }),
  ),
  /** After the unload step: null without one. */
  unloaded: Schema.NullOr(
    Schema.Struct({
      /** The largest displacement left once the load is off, mm. */
      permanentSet: ResultLocationSchema,
      /** The largest trusted von Mises stress left once the load is off, MPa; null if none. */
      residualStress: Schema.NullOr(ResultLocationSchema),
    }),
  ),
  /**
   * The same model solved again with the largest increment halved: the peak plastic strain (or
   * displacement without plasticity) on both; null when the check did not run.
   */
  incrementCheck: Schema.NullOr(
    Schema.Struct({
      maxIncrement: PairSchema,
      displacement: PairSchema,
      plasticStrain: Schema.NullOr(PairSchema),
    }),
  ),
}).annotate({ identifier: "NonlinearResult" })
export type NonlinearResult = typeof NonlinearResultSchema.Type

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
      /**
       * The share of the trusted volume (0 to 1) whose safety factor is below the target, or
       * below 1 (yield) when no target is set; null without a `min`, and in runs saved before
       * it was measured (decoded as null).
       */
      belowTarget: Schema.NullOr(
        Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
    }).check(
      Schema.makeFilter(
        (sf) =>
          sf.min !== null ||
          sf.belowTarget === null ||
          "peaks.safetyFactor.belowTarget needs a min: no safety factor, no share below it.",
      ),
    ),
    /**
     * Peak element (unaveraged) von Mises over trusted surface nodes, MPa: each element's own
     * stress at the node, the largest of those meeting there. Absent when there is none.
     */
    vonMisesElement: Schema.optionalKey(ResultLocationSchema),
    /**
     * Largest error indicator over trusted surface nodes: where the mesh most needs refining. A
     * ratio (the local energy-norm error over the part's mean), not a percentage of any stress.
     * Absent when there is none.
     */
    error: Schema.optionalKey(ResultLocationSchema),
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
  /** What every spring, rigid link and bolt carried; absent when the study has none. */
  connectors: Schema.optionalKey(Schema.Array(ConnectorRowSchema)),
  singularities: Schema.Array(
    Schema.Struct({
      at: Vec3Schema,
      /**
       * What every surface calls it: "the edge of the fixed support", "a sharp corner". Absent in
       * runs saved before it was kept; read it through `singularName`, which falls back to `region`.
       */
      name: Schema.optionalKey(Schema.String),
      /** Where it is: "the edge of the fixed support on the −X end of the plate". */
      region: Schema.String,
      edge: Schema.optionalKey(EdgeIdSchema),
      growthPct: Schema.Finite,
      /**
       * The local peak von Mises near the spot on the first mesh and the refined one, MPa; null
       * in runs saved before both were kept (decoded as null).
       */
      stress: Schema.NullOr(Schema.Struct({ first: Schema.Finite, refined: Schema.Finite })).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed(null)),
      ),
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
  /**
   * Each body's own peak and safety factor, in body order, for an assembly (absent for a single
   * part). A body's stress is averaged within that body only, and judged by its own yield.
   */
  bodies: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        /** Its handle, "body2". */
        body: Schema.String,
        /** Plain words for it: "the steel strip". */
        name: Schema.String,
        material: Schema.String,
        /** Peak von Mises over its trusted nodes, MPa; null when none is trusted. */
        peakVonMises: Schema.NullOr(Schema.Finite),
        /** Its yield over that peak; null without a yield or a peak. */
        minSafetyFactor: Schema.NullOr(Schema.Finite),
      }),
    ),
  ),
  /**
   * Each pair of bodies kept apart in the solve (free and contact pairs, assemblies specs 04 and
   * 05), in the order the study lists them; absent when there is none.
   */
  interfaces: Schema.optionalKey(Schema.Array(InterfaceResultSchema)),
  /** How a contact solve went: its increments; absent for a linear solve. */
  increments: Schema.optionalKey(IncrementsSchema),
  /** Each interface a preloaded bolt clamps, per bolt; absent without preloaded bolts. */
  joints: Schema.optionalKey(Schema.Array(JointResultSchema)),
  /** A nonlinear run's own results (plasticity, large deformation); absent on a linear run. */
  nonlinear: Schema.optionalKey(NonlinearResultSchema),
  /**
   * A linear run whose part turned further than small-deflection theory allows: the largest
   * rotation, rad, and where. Absent when it stayed small (or the run was nonlinear).
   */
  largeRotation: Schema.optionalKey(ResultLocationSchema),
}

export const StaticSummarySchema = Schema.Struct({
  ...summaryCommon("static"),
  ...STATIC_RESULTS,
  /** The last mesh-independence study of these results (study.converge); absent until one ran. */
  meshStudy: Schema.optionalKey(MeshStudySchema),
  /** The verdict before that study found the numbers do not settle; the next study starts from it. */
  beforeMeshStudy: Schema.optionalKey(VerdictSchema),
}).annotate({ identifier: "StaticSummary" })
export type StaticSummary = typeof StaticSummarySchema.Type

const Fraction3Schema = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, z: Schema.Finite })

/** A frequency (modal) solve: its elastic modes, lowest first (docs/specs/study-types/02). */
export const ModalSummarySchema = Schema.Struct({
  ...summaryCommon("modal"),
  modes: Schema.Array(
    Schema.Struct({
      /** 1 = the lowest elastic mode; rigid motions are not numbered. */
      n: Schema.Int,
      /** Hz */
      frequency: Schema.Finite,
      /** Effective mass fraction per direction, 0..1. */
      participation: Fraction3Schema,
      /** Where the normalised mode shape moves most. */
      peak: PlaceSchema,
      /** The shape in words: "the end at +X moving along Z". */
      motion: Schema.String,
      /** The mode within 0.5 % of this one (a repeated root, e.g. a square section), else null. */
      pairedWith: Schema.NullOr(Schema.Int),
    }),
  ),
  /** Effective mass fraction summed over the elastic modes found. */
  massParticipation: Fraction3Schema,
  /**
   * The motions the supports leave free, which come out near 0 Hz: counted and skipped, never
   * shown as mode 1. `motions` names them ("slide along X and turn about Z"); "" when none.
   */
  rigidModes: Schema.Struct({ count: Schema.Int, motions: Schema.String }),
}).annotate({ identifier: "ModalSummary" })
export type ModalSummary = typeof ModalSummarySchema.Type

/** A linear buckling solve: load factors on the static loads (docs/specs/study-types/03). */
export const BucklingSummarySchema = Schema.Struct({
  ...summaryCommon("buckling"),
  /** The positive factors, ascending: the load times `factor` buckles the part in that mode. */
  factors: Schema.Array(
    Schema.Struct({
      n: Schema.Int,
      factor: Schema.Finite,
      peak: PlaceSchema,
      /** The shape in words: "the end at +X moving along Y". */
      motion: Schema.String,
    }),
  ),
  /** Negative factors, smallest magnitude first: it would buckle there only if the load reversed. */
  reversed: Schema.Array(Schema.Struct({ n: Schema.Int, factor: Schema.Finite })),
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

/** Heat through one thermal boundary item, W: positive flows into the part. */
export const HeatBoundaryRowSchema = Schema.Struct({
  itemId: Schema.String,
  /** The item as the tree calls it: its name, else "Convection-1". */
  name: Schema.String,
  kind: Schema.Literals(THERMAL_KINDS),
  heat: Schema.Finite,
}).annotate({ identifier: "HeatBoundaryRow" })
export type HeatBoundaryRow = typeof HeatBoundaryRowSchema.Type

/**
 * A steady heat solve's numbers (docs/specs/study-types/05 §3): the temperature range, the
 * largest heat flux, the heat through each boundary, the balance of heat in against heat out
 * (worked out from the solved field), and how the peak and the boundary heat moved on a mesh
 * refined at the hottest point.
 */
const HEAT_RESULTS = {
  temperature: TemperatureRangeSchema,
  heatFlux: Schema.Struct({ max: ResultLocationSchema, unit: Schema.Literal("W/m^2") }),
  boundaries: Schema.Array(HeatBoundaryRowSchema),
  /** W: the sum of the boundaries' heat into the part and out of it, and their mismatch, %. */
  balance: Schema.Struct({ in: Schema.Finite, out: Schema.Finite, residualPct: Schema.Finite }),
  /**
   * The peak temperature on the first mesh and on the mesh refined around it, °C; how much the
   * peak's rise above the coldest boundary temperature changed, %; and the largest change of a
   * boundary's heat, % of the heat in. Null when the refined solve did not run.
   */
  convergence: Schema.NullOr(
    Schema.Struct({
      first: Schema.Finite,
      refined: Schema.Finite,
      risePct: Schema.Finite,
      heatPct: Schema.Finite,
    }),
  ),
}
export const HeatResultsSchema = Schema.Struct(HEAT_RESULTS).annotate({
  identifier: "HeatResults",
})
export type HeatResults = typeof HeatResultsSchema.Type

/** A steady-state heat transfer solve (docs/specs/study-types/05). */
export const ThermalSummarySchema = Schema.Struct({
  ...summaryCommon("thermal"),
  ...HEAT_RESULTS,
}).annotate({ identifier: "ThermalSummary" })
export type ThermalSummary = typeof ThermalSummarySchema.Type

/**
 * A heat solve, then a static solve under its temperatures on the same mesh (docs/specs/
 * study-types/07); or a static solve under one uniform temperature, when `heat` is null.
 */
export const ThermalStressSummarySchema = Schema.Struct({
  ...summaryCommon("thermalStress"),
  static: Schema.Struct(STATIC_RESULTS),
  /** The temperatures the static solve was loaded with. */
  temperature: TemperatureRangeSchema,
  /** The stress-free temperature, °C. */
  referenceTemperature: Schema.Finite,
  /** The heat solve's own numbers; null when the temperature was one uniform value. */
  heat: Schema.NullOr(HeatResultsSchema),
}).annotate({ identifier: "ThermalStressSummary" })
export type ThermalStressSummary = typeof ThermalStressSummarySchema.Type

/** A heat solve over time from a starting temperature (docs/specs/study-types/08). */
export const TransientThermalSummarySchema = Schema.Struct({
  ...summaryCommon("transientThermal"),
  /** s: how long the run is. */
  duration: Schema.Finite,
  /** Over the whole run; `time` is when the hottest point was reached, s. */
  temperature: Schema.Struct({ ...TemperatureRangeSchema.fields, time: Schema.Finite }),
  /** One row per solved instant: s, °C. */
  history: Schema.Array(
    Schema.Struct({ time: Schema.Finite, max: Schema.Finite, min: Schema.Finite }),
  ),
  /** When the hottest point first passed `maxTemperature`, s, and where; null when it never did. */
  firstExceeds: Schema.NullOr(
    Schema.Struct({ time: Schema.Finite, at: Vec3Schema, region: Schema.String }),
  ),
  /**
   * Where it was heading: the steady state's hottest point, °C, and how far the run's peak got
   * from the start towards it (0 to 1). Null when nothing lets heat leave (it keeps heating).
   */
  settled: Schema.NullOr(Schema.Struct({ max: Schema.Finite, fraction: Schema.Finite })),
  /** s: when the hottest point reached 63% of its rise; null when it never rose. */
  timeConstant: Schema.NullOr(Schema.Finite),
  /** Heat through each boundary at the end, W. */
  boundaries: Schema.Array(HeatBoundaryRowSchema),
  /** J over the run: stored in the part, in and out through the boundaries, and the mismatch, %. */
  energy: Schema.Struct({
    stored: Schema.Finite,
    in: Schema.Finite,
    out: Schema.Finite,
    residualPct: Schema.Finite,
  }),
  /** The peak with every increment halved, °C, and its change, % of the rise; null when not run. */
  timeStep: Schema.NullOr(Schema.Struct({ halved: Schema.Finite, changePct: Schema.Finite })),
}).annotate({ identifier: "TransientThermalSummary" })
export type TransientThermalSummary = typeof TransientThermalSummarySchema.Type

/** The Marin factors a fatigue life applies to the material's curve (1: none applied). */
const FatigueFactorsSchema = Schema.Struct({
  surface: Schema.Finite,
  size: Schema.Finite,
  load: Schema.Finite,
  reliability: Schema.Finite,
  temperature: Schema.Finite,
})

/** One block of the duty at the governing spot: its cycle, the life it allows and its damage. */
const FatigueBlockResultSchema = Schema.Struct({
  /** The peak as a multiple of the study's loads. */
  scale: Schema.Finite,
  /** R = Smin / Smax of the block's cycle. */
  ratio: Schema.Finite,
  cycles: Schema.Finite,
  /** Cycles to failure under this block alone; null when it does no damage (below the limit). */
  life: Schema.NullOr(Schema.Finite),
  /** cycles / life: its share of Miner's sum. */
  damage: Schema.Finite,
})

/**
 * Cycles to failure from a static solve and the material's S-N curve (docs/specs/study-types/
 * 09-fatigue.md). Every number is read at the governing spot: the trusted surface node with the
 * most damage, outside the static run's excluded singular regions.
 */
export const FatigueSummarySchema = Schema.Struct({
  ...summaryCommon("fatigue"),
  /** The equivalent stress the curve is entered with. */
  measure: Schema.Literals(STRESS_MEASURES),
  life: Schema.Struct({
    /** Cycles to failure at the governing spot (repeats of a spectrum); null beyond the data. */
    cycles: Schema.NullOr(Schema.Finite),
    /** Life is more than this, where the curve's data (as Loadpath uses it) end; else null. */
    beyond: Schema.NullOr(Schema.Finite),
    /** Below the material's endurance limit everywhere: no failure predicted. */
    infinite: Schema.Boolean,
  }),
  /** The cycles the part must last (minLife, or the spectrum's total); null when none is set. */
  required: Schema.NullOr(Schema.Finite),
  /**
   * The factor every load could be multiplied by and still last the required cycles; null with
   * nothing required, or when that life is outside the curve's data.
   */
  safetyFactor: Schema.NullOr(Schema.Finite),
  /** The safety factor the verdict judges against: the target, a company minimum, or 1. */
  target: Schema.Finite,
  /** Miner's sum of the required duty at the governing spot (above 1 fails); null when none. */
  damage: Schema.NullOr(Schema.Finite),
  /**
   * The cycle at the governing spot (MPa): its amplitude and mean in the stress measure, and the
   * fully reversed amplitude the curve is read at after mean stress and Marin's factors.
   */
  governing: Schema.Struct({
    ...ResultLocationSchema.fields,
    amplitude: Schema.Finite,
    mean: Schema.Finite,
    equivalent: Schema.Finite,
  }),
  blocks: Schema.Array(FatigueBlockResultSchema),
  factors: FatigueFactorsSchema,
  curve: Schema.Struct({
    material: Schema.String,
    /** Where the curve comes from: a handbook figure, a book's equation, own test data. */
    source: Schema.String,
    /** The test the curve fits, in words. */
    conditions: Schema.String,
    /** How mean stress was taken into account, in words. */
    meanStress: Schema.String,
  }),
  /** The static solve the cycle came from. */
  static: Schema.Struct(STATIC_RESULTS),
}).annotate({ identifier: "FatigueSummary" })
export type FatigueSummary = typeof FatigueSummarySchema.Type

/** Each analysis type's summary: one member of the ResultSummary union per type. */
export const SUMMARY_SCHEMAS = {
  static: StaticSummarySchema,
  modal: ModalSummarySchema,
  buckling: BucklingSummarySchema,
  thermal: ThermalSummarySchema,
  thermalStress: ThermalStressSummarySchema,
  transientThermal: TransientThermalSummarySchema,
  fatigue: FatigueSummarySchema,
} as const satisfies { readonly [K in AnalysisType]: Schema.Top }

/**
 * A run's summary, tagged by `analysis`. The common part (status, verdict, quality, mesh, units)
 * has one shape for every type; each member adds its own numbers. Read a type's numbers through
 * a per-type table, never by comparing `analysis` (test/no-kind-switch.test.ts).
 */
export type ResultSummary =
  | StaticSummary
  | ModalSummary
  | BucklingSummary
  | ThermalSummary
  | ThermalStressSummary
  | TransientThermalSummary
  | FatigueSummary
/** The JSON form of a summary. */
export type ResultSummaryJson = (typeof SUMMARY_SCHEMAS)[AnalysisType]["Encoded"]
// Typed as a codec, not inferred: the inferred union is too large for the snapshot and RPC types.
export const ResultSummarySchema: Schema.Codec<ResultSummary, ResultSummaryJson> = Schema.Union([
  StaticSummarySchema,
  ModalSummarySchema,
  BucklingSummarySchema,
  ThermalSummarySchema,
  ThermalStressSummarySchema,
  TransientThermalSummarySchema,
  FatigueSummarySchema,
]).annotate({ identifier: "ResultSummary" })
export type SummaryOf<K extends AnalysisType> = Extract<ResultSummary, { readonly analysis: K }>

/** One function per analysis type, each taking that type's summary. */
export type SummaryTable<R> = { readonly [K in AnalysisType]: (summary: SummaryOf<K>) => R }

/**
 * Run the table entry for the summary's type. The one place a summary's type is looked at: every
 * per-type behaviour is a table passed here, never a comparison of `analysis`.
 */
export const matchSummary = <R>(summary: ResultSummary, table: SummaryTable<R>): R => {
  const run = <K extends AnalysisType>(s: SummaryOf<K> & { readonly analysis: K }): R =>
    table[s.analysis](s)
  return run(summary)
}

/** The numbers of a static solve: its peaks, reactions, applied total and singularities. */
export type StaticResults = Pick<
  StaticSummary,
  | "peaks"
  | "reactions"
  | "appliedTotal"
  | "connectors"
  | "singularities"
  | "limits"
  | "meshStudy"
  | "interfaces"
  | "joints"
  | "nonlinear"
  | "largeRotation"
>

const STATIC_RESULTS_OF: SummaryTable<StaticResults | null> = {
  static: (s) => s,
  modal: () => null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: (s) => s.static,
  transientThermal: () => null,
  fatigue: (s) => s.static,
}

/**
 * The static solve inside a summary, for the types that have one (static, thermal stress,
 * fatigue), else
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
  transientThermal: () => null,
  fatigue: () => null,
}

/** What changed since the last run's toolchain and how far the trusted peak moved; null if nothing. */
export const summaryRunChange = (summary: ResultSummary): string | null =>
  runChangeSentence(summary.run, staticResultsOf(summary)?.peaks.vonMises.value ?? null)

/** The summary itself when it is a static study's, else null. */
export const staticSummaryOf = (summary: ResultSummary): StaticSummary | null =>
  matchSummary(summary, STATIC_SUMMARY_OF)

// ---------------------------------------------------------------------------------------------
// Session events and command results

export { RUN_STAGES } from "./progress"
export const JOB_KINDS = ["import", "open", "run", "sweep", "report", "mesh", "converge"] as const
export type JobKind = (typeof JOB_KINDS)[number]
/** How a job ended: its work finished (whatever its answer), failed, or was cancelled. */
export const JOB_OUTCOMES = ["done", "failed", "cancelled"] as const
export type JobOutcome = (typeof JOB_OUTCOMES)[number]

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

/** The part's file changed on disk after the study read it: when the change was noticed. */
export const PartChangedSchema = Schema.Struct({
  /** The file's name, as the study names its part. */
  file: Schema.String,
  at: Schema.String,
}).annotate({ identifier: "PartChanged" })
export type PartChanged = typeof PartChangedSchema.Type

/**
 * How the study keeps up with its part's file: whether a change re-imports and re-runs on its own
 * (study.follow, and who turned it on), the file watched, and a change not yet read. Also the
 * value of study.follow.
 */
export const FollowStateSchema = Schema.Struct({
  autoRerun: Schema.Boolean,
  /** Who turned automatic re-runs on; null while they are off. */
  by: Schema.NullOr(AuthorSchema),
  /** The part's file name, while it is watched; null without a part file or a host that watches. */
  watching: Schema.NullOr(Schema.String),
  /** The file changed after the part was read and has not been read again; null when it has not. */
  changed: Schema.NullOr(PartChangedSchema),
}).annotate({ identifier: "FollowState" })
export type FollowState = typeof FollowStateSchema.Type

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
  /**
   * The part's file changed on disk and is whole again: the study offers to re-import and re-run,
   * or does it on its own when study.follow turned that on (`autoRerun`).
   */
  Schema.Struct({
    type: Schema.Literal("part.changed"),
    file: Schema.String,
    autoRerun: Schema.Boolean,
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
  Schema.Struct({ type: Schema.Literal("study.changed"), reason: Schema.Literal("open") }),
  /** history.undo or history.redo moved: who moved it, and every change it moved, in that order. */
  Schema.Struct({
    type: Schema.Literal("study.changed"),
    reason: Schema.Literals(["undo", "redo"]),
    by: AuthorSchema,
    entries: Schema.Array(HistoryEntrySchema),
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
    /** view.focus look "normal": the faces to look straight at, instead of easing to `at`. */
    normal: Schema.optionalKey(Schema.Array(FaceIdSchema)),
  }),
  /** view.set: the app draws its results this way (fields left out stay as they are). */
  Schema.Struct({ type: Schema.Literal("view.set"), author: AuthorSchema, ...VIEW_SHOWN_FIELDS }),
  /** view.focus with a view: the app turns to that standard view when `camera` is true. */
  Schema.Struct({
    type: Schema.Literal("view.turn"),
    author: AuthorSchema,
    view: Schema.Literals(APP_VIEWS),
    camera: Schema.Boolean,
  }),
  /** results.probe with pin: the app places a probe marker at `at` on the current result. */
  Schema.Struct({ type: Schema.Literal("probe.pinned"), author: AuthorSchema, at: Vec3Schema }),
  /**
   * selection.set: the app selects these faces, as if the user had picked them; `item` when the
   * target was a study item, whose tree row the app then selects and brings into view.
   */
  Schema.Struct({
    type: Schema.Literal("selection.set"),
    author: AuthorSchema,
    faces: Schema.Array(FaceIdSchema),
    item: Schema.NullOr(ItemIdSchema),
  }),
  /** report.export with `show: true`: the app opens its report view on the report just written. */
  Schema.Struct({
    type: Schema.Literal("report.show"),
    author: AuthorSchema,
    path: Schema.String,
    format: Schema.Literals(REPORT_FORMATS),
  }),
  /** A review note was added, answered, resolved, rejected or reopened; the study did not change. */
  Schema.Struct({
    type: Schema.Literal("markups.changed"),
    author: AuthorSchema,
    id: MarkupIdSchema,
    change: Schema.String,
  }),
  /**
   * A proposal was made (pending) or stopped waiting: accepted, rejected, or stale because the
   * setup changed first. The snapshot's proposal has the details (the reason of a rejection).
   */
  Schema.Struct({
    type: Schema.Literal("proposal.changed"),
    id: ProposalIdSchema,
    state: Schema.Literals(PROPOSAL_STATES),
  }),
  /**
   * The company standards in force changed: their file was edited, added, removed or chosen. The
   * snapshot's `standards` has them.
   */
  Schema.Struct({ type: Schema.Literal("standards.changed") }),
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

const CommandResultUnion = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    value: Schema.Unknown,
    events: Schema.Array(SessionEventSchema),
  }),
  Schema.Struct({ ok: Schema.Literal(false), error: LoadpathErrorReplyJsonSchema }),
]).annotate({ identifier: "CommandResult" })

/**
 * The command result's schema under a name of its own, like StudySnapshotCodec: rpc.ts refers to
 * it by name, where the union's inferred type would outgrow what the compiler will write.
 */
export interface CommandResultCodec extends Schema.Union<typeof CommandResultUnion.members> {}
export const CommandResultSchema: CommandResultCodec = CommandResultUnion

/** A command result as a Result: its value, or its error back as a LoadpathError class. */
export const outcomeOf = <A>(result: CommandResult<A>): Result.Result<A, LoadpathError> =>
  result.ok ? Result.succeed(result.value) : Result.fail(errorFromReply(result.error))
