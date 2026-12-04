import { Result, Schema } from "effect"
import {
  type CommandName,
  REPORT_FORMATS,
  RENDER_FIELDS,
  RENDER_VIEWS,
  SweepParameterSchema,
  APP_VIEWS,
  VIEW_SETTING_FIELDS,
} from "./commands"
import { issueToError } from "./decode"
import { type LoadpathError, LoadpathErrorReplyJsonSchema } from "./errors"
import { FaceIdSchema, ItemIdSchema, Vec3Schema } from "./geometry"
import { HealedRepairSchema } from "./import-report"
import {
  AgentsStateSchema,
  AuthorSchema,
  GeometryQueryResultSchema,
  ProblemSchema,
  RematchReportSchema,
  type ResultSummary,
  ResultSummarySchema,
} from "./results"
import { ResultMetricsSchema, metricsOf } from "./metrics"
import { HistorySnapshotSchema, ItemSnapshotSchema, SelectionSnapshotSchema } from "./snapshot"

/*
 * The `value` of a successful command result, per command. The server's answers are typed by
 * these schemas (it cannot return a shape they do not describe) and every client decodes with
 * them, so a client never keeps a private copy of a result shape.
 */

// ---------------------------------------------------------------------------------------------
// Changes and history

/** Any mutating command except geometry.import. */
export const AppliedSchema = Schema.Struct({
  entry: HistorySnapshotSchema,
  /** What the change did, without its author: "Set material al-6061-t6" (the entry's `change`). */
  change: Schema.String,
  /** `change` with its author, for display. */
  sentence: Schema.String,
  /** Ids of items the command created (support.add, load.add, mesh.refine). */
  created: Schema.Array(ItemIdSchema),
}).annotate({ identifier: "Applied" })
export type Applied = typeof AppliedSchema.Type

export const ImportedSchema = Schema.Struct({
  ...AppliedSchema.fields,
  faces: Schema.Finite,
  features: Schema.Finite,
  rematch: RematchReportSchema,
}).annotate({ identifier: "Imported" })
export type Imported = typeof ImportedSchema.Type

/** geometry.heal: the healed file, imported as the study geometry, and what healing changed. */
export const HealedSchema = Schema.Struct({
  ...ImportedSchema.fields,
  /** The healed STEP file Loadpath wrote and imported. */
  path: Schema.String,
  repair: HealedRepairSchema,
}).annotate({ identifier: "Healed" })
export type Healed = typeof HealedSchema.Type

/** history.undo and history.redo: every change undone or redone, in the order it happened. */
export const HistoryMoveSchema = Schema.Struct({
  /** Newest first for undo, oldest first for redo: the order the changes were reverted or replayed. */
  entries: Schema.Array(HistorySnapshotSchema),
  /** The last of `entries` (null if there was none). */
  entry: Schema.NullOr(HistorySnapshotSchema),
  /** `entry`'s sentence with its author. */
  sentence: Schema.NullOr(Schema.String),
  canUndo: Schema.Boolean,
  canRedo: Schema.Boolean,
}).annotate({ identifier: "HistoryMove" })
export type HistoryMove = typeof HistoryMoveSchema.Type

export const ProblemsSchema = Schema.Array(ProblemSchema)

// ---------------------------------------------------------------------------------------------
// study.check

export const INTENT_TOPICS = ["material", "support", "load", "criteria"] as const
export type IntentTopic = (typeof INTENT_TOPICS)[number]

/** The history entry that last set a line's value: who set it, and how far to undo it. */
export const SetBySchema = Schema.Struct({
  entry: Schema.String.check(Schema.isPattern(/^h-[1-9][0-9]*$/)),
  cmd: Schema.String,
  author: AuthorSchema,
}).annotate({ identifier: "SetBy" })
export type SetBy = typeof SetBySchema.Type

/**
 * One fact of the setup in plain words ("Held fixed at the left hole in the base"), never a face
 * id. `item` is the support or load it describes; `setBy` is null when nothing in the study's
 * history set it (a study file written before history was kept, or the empty default).
 */
export const IntentLineSchema = Schema.Struct({
  topic: Schema.Literals(INTENT_TOPICS),
  sentence: Schema.String,
  item: Schema.optionalKey(ItemIdSchema),
  setBy: Schema.NullOr(SetBySchema),
}).annotate({ identifier: "IntentLine" })
export type IntentLine = typeof IntentLineSchema.Type

/**
 * study.check: the problems (with `expect`, every way the setup differs from the request too)
 * and the setup restated in words, material, supports, loads, then criteria.
 */
export const StudyCheckedSchema = Schema.Struct({
  problems: ProblemsSchema,
  intent: Schema.Array(IntentLineSchema),
}).annotate({ identifier: "StudyChecked" })
export type StudyChecked = typeof StudyCheckedSchema.Type

// ---------------------------------------------------------------------------------------------
// results.probe

const ProbeUnitsSchema = Schema.Struct({
  length: Schema.Literal("mm"),
  stress: Schema.Literal("MPa"),
})

/**
 * Whether a probed stress (and the safety factor derived from it) is a real value. Inside an
 * excluded singular region it is not, and `untrustedReason` says which singularity and why.
 */
const trust = <F extends Schema.Struct.Fields>(fields: F) =>
  Schema.Union([
    Schema.Struct({ ...fields, trusted: Schema.Literal(true) }),
    Schema.Struct({ ...fields, trusted: Schema.Literal(false), untrustedReason: Schema.String }),
  ])

/** results.probe with pin: whether a probe marker went up in an app ("no-app": none is open). */
const pinned = Schema.optionalKey(Schema.Literals(["shown", "no-app"]))

export const PointProbeSchema = trust({
  at: Vec3Schema,
  pinned,
  method: Schema.Literals(["interpolated", "nearest-node"]),
  /** Distance from the point to the nearest node, when the point is outside the part. */
  distance: Schema.optionalKey(Schema.Finite),
  note: Schema.optionalKey(Schema.String),
  region: Schema.String,
  vonMises: Schema.Finite,
  displacement: Vec3Schema,
  displacementMagnitude: Schema.Finite,
  principal: Vec3Schema,
  safetyFactor: Schema.NullOr(Schema.Finite),
  units: ProbeUnitsSchema,
}).annotate({ identifier: "PointProbe" })
export type PointProbe = typeof PointProbeSchema.Type

const StatsFields = { min: Schema.Finite, max: Schema.Finite, mean: Schema.Finite }

/**
 * Statistics over faces. Stress statistics leave out nodes inside excluded singular regions;
 * when every node is inside one, they cover all nodes and `trusted` is false.
 */
export const RegionProbeSchema = trust({
  faces: Schema.Array(FaceIdSchema),
  pinned,
  nodes: Schema.Finite,
  vonMises: Schema.Struct({ ...StatsFields, maxAt: Vec3Schema }),
  displacementMagnitude: Schema.Struct({ ...StatsFields, maxAt: Vec3Schema }),
  safetyFactor: Schema.NullOr(Schema.Struct({ ...StatsFields, minAt: Vec3Schema })),
  /** Nodes inside excluded singular regions, left out of the stress statistics when trusted. */
  excludedNodes: Schema.Finite,
  note: Schema.String,
  units: ProbeUnitsSchema,
}).annotate({ identifier: "RegionProbe" })
export type RegionProbe = typeof RegionProbeSchema.Type

export const ProbeResultSchema = Schema.Union([PointProbeSchema, RegionProbeSchema]).annotate({
  identifier: "ProbeResult",
})
export type ProbeResult = typeof ProbeResultSchema.Type

// ---------------------------------------------------------------------------------------------
// results.render

/** Every text drawn on a rendered picture, so an agent can quote it without reading pixels. */
export const RenderAnnotationsSchema = Schema.Struct({
  /** Title block lines, top left. */
  title: Schema.Array(Schema.String),
  legend: Schema.NullOr(
    Schema.Struct({
      heading: Schema.String,
      range: Schema.Tuple([Schema.Finite, Schema.Finite]),
      /** Tick labels, max first. */
      ticks: Schema.Array(Schema.String),
    }),
  ),
  /** Callouts with leader lines: "Max 50.98 MPa", "Min 1.44" (factor of safety), "Singular 1". */
  callouts: Schema.Array(Schema.Struct({ text: Schema.String, at: Vec3Schema })),
  /**
   * Legend footer notes ("Yield 276 above scale", "Hatched: singular, peak 118.8", "Deformation
   * scale 47.6") and notes at the bottom left ("Max 48.64 MPa, hidden in this view").
   */
  notes: Schema.Array(Schema.String),
  /** Swatch key entries (setup views), e.g. "Fixture (1 face hidden in this view)". */
  key: Schema.Array(Schema.String),
}).annotate({ identifier: "RenderAnnotations" })
export type RenderAnnotations = typeof RenderAnnotationsSchema.Type

export const RenderResultSchema = Schema.Struct({
  mimeType: Schema.Literal("image/png"),
  base64: Schema.String,
  field: Schema.Literals(RENDER_FIELDS),
  view: Schema.Literals(RENDER_VIEWS),
  width: Schema.Finite,
  height: Schema.Finite,
  annotations: RenderAnnotationsSchema,
}).annotate({ identifier: "RenderResult" })
export type RenderResult = typeof RenderResultSchema.Type

// ---------------------------------------------------------------------------------------------
// study.sweep

const SweepValueSchema = Schema.Union([Schema.String, Schema.Finite])

export const SweepRowSchema = Schema.Union([
  Schema.Struct({
    value: SweepValueSchema,
    ok: Schema.Literal(true),
    metrics: ResultMetricsSchema,
    headline: Schema.String,
  }),
  Schema.Struct({
    value: SweepValueSchema,
    ok: Schema.Literal(false),
    error: LoadpathErrorReplyJsonSchema,
  }),
]).annotate({ identifier: "SweepRow" })
export type SweepRow = typeof SweepRowSchema.Type

/** The sweep row for one value that ran. */
export const sweepRow = (value: string | number, summary: ResultSummary): SweepRow => ({
  value,
  ok: true,
  metrics: metricsOf(summary),
  headline: summary.verdict.headline,
})

export const SweepResultSchema = Schema.Struct({
  parameter: SweepParameterSchema,
  rows: Schema.Array(SweepRowSchema),
  limit: Schema.Finite,
}).annotate({ identifier: "SweepResult" })
export type SweepResult = typeof SweepResultSchema.Type

// ---------------------------------------------------------------------------------------------
// Files

export const ReportResultSchema = Schema.Struct({
  path: Schema.String,
  format: Schema.Literals(REPORT_FORMATS),
  bytes: Schema.Finite,
  /** The pictures in the report: "setup", "vonMises", "displacement", "safetyFactor". */
  images: Schema.Array(Schema.String),
  /** Only with `show: true`: whether an app opened its report view ("no-app": none is open). */
  app: Schema.optionalKey(Schema.Literals(["shown", "no-app"])),
}).annotate({ identifier: "ReportResult" })
export type ReportResult = typeof ReportResultSchema.Type

export const SavedSchema = Schema.Struct({ path: Schema.String, bytes: Schema.Finite }).annotate({
  identifier: "Saved",
})
export type Saved = typeof SavedSchema.Type

export const OpenedSchema = Schema.Struct({
  path: Schema.String,
  geometry: Schema.Literals(["none", "detached", "loaded"]),
  rematch: Schema.NullOr(RematchReportSchema),
  /** Why the geometry could not be loaded, when it could not. */
  note: Schema.optionalKey(Schema.String),
  problems: ProblemsSchema,
}).annotate({ identifier: "Opened" })
export type Opened = typeof OpenedSchema.Type

// ---------------------------------------------------------------------------------------------
// Per command

/** The schema of each command's result value. */
/**
 * study.run's answer, never a silent ok: "solved" when this request ran (or attached to) a solve,
 * "alreadyFresh" when the results were already of this very study and no job ran.
 */
export const RunAnsweredSchema = Schema.Struct({
  outcome: Schema.Literals(["solved", "alreadyFresh"]),
  summary: ResultSummarySchema,
}).annotate({ identifier: "RunAnswered" })
export type RunAnswered = typeof RunAnsweredSchema.Type

/** What study.cancel stopped. */
export const CancelledSchema = Schema.Struct({
  cancelled: Schema.Literals(["run", "sweep"]),
}).annotate({ identifier: "Cancelled" })
export type Cancelled = typeof CancelledSchema.Type

/** study.apply: what each command did, the items and sets it made, and the check after it. */
export const StudyAppliedSchema = Schema.Struct({
  /** True when nothing was committed (the answer is what applying would do). */
  dryRun: Schema.Boolean,
  /** One per command, in order. */
  applied: Schema.Array(AppliedSchema),
  /** The items the commands created, as they would appear in the snapshot. */
  items: Schema.Array(ItemSnapshotSchema),
  /** The named sets the commands named. */
  selections: Schema.Array(SelectionSnapshotSchema),
  /** study.check of the study after the commands. */
  problems: Schema.Array(ProblemSchema),
}).annotate({ identifier: "StudyApplied" })
export type StudyApplied = typeof StudyAppliedSchema.Type

// ---------------------------------------------------------------------------------------------
// view.focus

/** What view.focus showed: the point, the faces highlighted and the place in words. */
const FocusedSpot = {
  at: Vec3Schema,
  faces: Schema.Array(FaceIdSchema),
  place: Schema.String,
}

/**
 * Whether the user's camera moved: "moved" (it eases to the spot), "held" (the user moved the
 * camera `userMovedMsAgo` ms ago, so it stays; the agent's cursor still points there) or
 * "no-app" (no app is showing this session; nothing on screen changed).
 */
export const ViewFocusedSchema = Schema.Union([
  Schema.Struct({ ...FocusedSpot, camera: Schema.Literal("moved") }),
  Schema.Struct({
    ...FocusedSpot,
    camera: Schema.Literal("held"),
    userMovedMsAgo: Schema.Finite,
  }),
  Schema.Struct({ ...FocusedSpot, camera: Schema.Literal("no-app") }),
  /** A standard view of the whole part (view.focus with `view`). */
  Schema.Struct({ view: Schema.Literals(APP_VIEWS), camera: Schema.Literal("moved") }),
  Schema.Struct({
    view: Schema.Literals(APP_VIEWS),
    camera: Schema.Literal("held"),
    userMovedMsAgo: Schema.Finite,
  }),
  Schema.Struct({ view: Schema.Literals(APP_VIEWS), camera: Schema.Literal("no-app") }),
]).annotate({ identifier: "ViewFocused" })
export type ViewFocused = typeof ViewFocusedSchema.Type

/** How the app is asked to draw the results (view.set's fields, as given). */
export const ViewSettingsSchema = Schema.Struct(VIEW_SETTING_FIELDS).annotate({
  identifier: "ViewSettings",
})
export type ViewSettings = typeof ViewSettingsSchema.Type

/** view.set: what was asked, and whether an app is showing it ("no-app": nothing changed). */
export const ViewSettingsSetSchema = Schema.Struct({
  settings: ViewSettingsSchema,
  app: Schema.Literals(["shown", "no-app"]),
}).annotate({ identifier: "ViewSettingsSet" })
export type ViewSettingsSet = typeof ViewSettingsSetSchema.Type

/** selection.set: the faces now selected in the app, the place in words, and whether an app is open. */
export const SelectionShownSchema = Schema.Struct({
  ...FocusedSpot,
  app: Schema.Literals(["shown", "no-app"]),
}).annotate({ identifier: "SelectionShown" })
export type SelectionShown = typeof SelectionShownSchema.Type

/** The value schema per command, by name (an inferred type would be too long to emit). */
interface CommandValueSchemas {
  readonly "geometry.import": typeof ImportedSchema
  readonly "geometry.heal": typeof HealedSchema
  readonly "study.new": typeof AppliedSchema
  readonly "selection.name": typeof AppliedSchema
  readonly "selection.remove": typeof AppliedSchema
  readonly "material.assign": typeof AppliedSchema
  readonly "support.add": typeof AppliedSchema
  readonly "load.add": typeof AppliedSchema
  readonly "mesh.set": typeof AppliedSchema
  readonly "mesh.refine": typeof AppliedSchema
  readonly "study.set": typeof AppliedSchema
  readonly "item.update": typeof AppliedSchema
  readonly "item.remove": typeof AppliedSchema
  readonly "item.suppress": typeof AppliedSchema
  readonly "geometry.query": typeof GeometryQueryResultSchema
  readonly "study.check": typeof StudyCheckedSchema
  readonly "study.run": typeof RunAnsweredSchema
  readonly "results.summary": typeof ResultSummarySchema
  readonly "results.probe": typeof ProbeResultSchema
  readonly "results.render": typeof RenderResultSchema
  readonly "study.sweep": typeof SweepResultSchema
  readonly "report.export": typeof ReportResultSchema
  readonly "study.save": typeof SavedSchema
  readonly "study.open": typeof OpenedSchema
  readonly "history.undo": typeof HistoryMoveSchema
  readonly "history.redo": typeof HistoryMoveSchema
  readonly "agents.pause": typeof AgentsStateSchema
  readonly "study.cancel": typeof CancelledSchema
  readonly "study.apply": typeof StudyAppliedSchema
  readonly "view.focus": typeof ViewFocusedSchema
  readonly "view.set": typeof ViewSettingsSetSchema
  readonly "selection.set": typeof SelectionShownSchema
}

export const COMMAND_VALUE_SCHEMAS: CommandValueSchemas = {
  "geometry.import": ImportedSchema,
  "geometry.heal": HealedSchema,
  "study.new": AppliedSchema,
  "selection.name": AppliedSchema,
  "selection.remove": AppliedSchema,
  "material.assign": AppliedSchema,
  "support.add": AppliedSchema,
  "load.add": AppliedSchema,
  "mesh.set": AppliedSchema,
  "mesh.refine": AppliedSchema,
  "study.set": AppliedSchema,
  "item.update": AppliedSchema,
  "item.remove": AppliedSchema,
  "item.suppress": AppliedSchema,
  "geometry.query": GeometryQueryResultSchema,
  "study.check": StudyCheckedSchema,
  "study.run": RunAnsweredSchema,
  "results.summary": ResultSummarySchema,
  "results.probe": ProbeResultSchema,
  "results.render": RenderResultSchema,
  "study.sweep": SweepResultSchema,
  "report.export": ReportResultSchema,
  "study.save": SavedSchema,
  "study.open": OpenedSchema,
  "history.undo": HistoryMoveSchema,
  "history.redo": HistoryMoveSchema,
  "agents.pause": AgentsStateSchema,
  "study.cancel": CancelledSchema,
  "study.apply": StudyAppliedSchema,
  "view.focus": ViewFocusedSchema,
  "view.set": ViewSettingsSetSchema,
  "selection.set": SelectionShownSchema,
} satisfies { readonly [K in CommandName]: Schema.Top }

/** What a successful command `K` returns as its `value`. */
export type CommandValue<K extends CommandName> = (typeof COMMAND_VALUE_SCHEMAS)[K]["Type"]

/**
 * Decode a command's result value at a client boundary. Unknown fields are ignored, so a client
 * keeps working when a newer session adds fields; a missing or mistyped field means the client
 * and the session run incompatible Loadpath versions: `UnexpectedResult`.
 */
export const decodeCommandValue = <K extends CommandName>(
  cmd: K,
  value: unknown,
): Result.Result<CommandValue<K>, LoadpathError> => {
  const schema = COMMAND_VALUE_SCHEMAS[cmd] as Schema.Codec<CommandValue<K>, unknown>
  return Result.mapError(Schema.decodeUnknownResult(schema)(value), (error) =>
    issueToError(error.issue, {
      what: `${cmd} result`,
      code: "UnexpectedResult",
      fix: "The client and the Loadpath session are probably different versions; update both to the same version.",
    }),
  )
}
