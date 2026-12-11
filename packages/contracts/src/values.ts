import { ProjectMadeSchema, ProjectsViewSchema } from "./projects"
import { Result, Schema } from "effect"
import {
  type CommandName,
  REPORT_FORMATS,
  RESULT_EXPORT_FORMATS,
  RENDER_FIELDS,
  RENDER_VIEWS,
  SweepParameterSchema,
  APP_VIEWS,
  VIEW_SHOWN_FIELDS,
} from "./commands"
import { ANALYSIS_TYPES } from "./analysis"
import { issueToError } from "./decode"
import { type LoadpathError, LoadpathErrorReplyJsonSchema } from "./errors"
import { FaceIdSchema, ItemIdSchema, Vec3Schema } from "./geometry"
import { DeclaredUnitSchema } from "./length-units"
import { HealedRepairSchema } from "./import-report"
import {
  AgentsStateSchema,
  FollowStateSchema,
  GeometryQueryResultSchema,
  ProblemSchema,
  RematchReportSchema,
  type ResultSummary,
  ResultSummarySchema,
  RunComparisonSchema,
} from "./results"
import { MarkupChangedSchema, MarkupsListedSchema } from "./markups"
import { MaterialsFoundSchema } from "./material-search"
import { MeshGeneratedSchema } from "./mesh-preview"
import { SampleNameSchema } from "./samples"
import { ResultMetricsSchema, metricsOf } from "./metrics"
import { IntentLineSchema } from "./intent-lines"
import { StandardsSnapshotSchema } from "./standards"
import { TabsViewSchema } from "./tabs"
import { UpdateViewSchema } from "./updates"
import {
  HistorySnapshotSchema,
  HistoryStepSchema,
  ItemSnapshotSchema,
  ProposalRefSchema,
  ProposalSnapshotSchema,
  SelectionSnapshotSchema,
} from "./snapshot"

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
  /**
   * The length unit the file says it is in (null when it names none), so a size that is off can
   * be read against it; with `units` the file was read in that unit instead.
   */
  declaredUnit: DeclaredUnitSchema,
  /** For more than one body: how many, and the connections found between them, in words. */
  connections: Schema.optionalKey(Schema.String),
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
  /** What the next undo and redo would move now, as in the snapshot (null when nothing can). */
  undoNext: HistoryStepSchema,
  redoNext: HistoryStepSchema,
}).annotate({ identifier: "HistoryMove" })
export type HistoryMove = typeof HistoryMoveSchema.Type

export const ProblemsSchema = Schema.Array(ProblemSchema)

// ---------------------------------------------------------------------------------------------
// study.check

export {
  INTENT_TOPICS,
  type IntentTopic,
  SetBySchema,
  type SetBy,
  IntentLineSchema,
  type IntentLine,
} from "./intent-lines"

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
  /** Present when the probe carries a heat solve's values (thermal stress). */
  temperature: Schema.optionalKey(Schema.Literal("°C")),
  heatFlux: Schema.optionalKey(Schema.Literal("W/m^2")),
})

/** A heat probe's units: lengths, temperatures and heat flux. */
const HeatProbeUnitsSchema = Schema.Struct({
  length: Schema.Literal("mm"),
  temperature: Schema.Literal("°C"),
  heatFlux: Schema.Literal("W/m^2"),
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
  /** The body the point is in, in words, on a part of several bodies: its stress and yield are read. */
  body: Schema.optionalKey(Schema.String),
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
  /** The error indicator: the local energy-norm error over the part's mean, a ratio. */
  error: Schema.Finite,
  /** Equivalent plastic strain, a fraction (0.004 = 0.4%); absent on a run without plasticity. */
  plasticStrain: Schema.optionalKey(Schema.Finite),
  /** °C, for a run that solved heat with the stress (thermal stress). */
  temperature: Schema.optionalKey(Schema.Finite),
  /** W/m², the heat flux's magnitude, for a run that solved heat with the stress. */
  heatFlux: Schema.optionalKey(Schema.Finite),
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
  /** The body the faces are on, in words, on a part of several bodies. */
  body: Schema.optionalKey(Schema.String),
  nodes: Schema.Finite,
  vonMises: Schema.Struct({ ...StatsFields, maxAt: Vec3Schema }),
  displacementMagnitude: Schema.Struct({ ...StatsFields, maxAt: Vec3Schema }),
  safetyFactor: Schema.NullOr(Schema.Struct({ ...StatsFields, minAt: Vec3Schema })),
  error: Schema.Struct({ ...StatsFields, maxAt: Vec3Schema }),
  /** Equivalent plastic strain, fractions; absent on a run without plasticity. */
  plasticStrain: Schema.optionalKey(Schema.Struct({ ...StatsFields, maxAt: Vec3Schema })),
  /** °C and W/m², for a run that solved heat with the stress (thermal stress). */
  temperature: Schema.optionalKey(Schema.Struct({ ...StatsFields, maxAt: Vec3Schema })),
  heatFlux: Schema.optionalKey(Schema.Struct({ ...StatsFields, maxAt: Vec3Schema })),
  /** Nodes inside excluded singular regions, left out of the stress statistics when trusted. */
  excludedNodes: Schema.Finite,
  note: Schema.String,
  units: ProbeUnitsSchema,
}).annotate({ identifier: "RegionProbe" })
export type RegionProbe = typeof RegionProbeSchema.Type

/**
 * A heat run's values at a point (thermal, transient thermal): the temperature, °C, and the heat
 * flux's magnitude, W/m², at the instant the run shows (`time`, s; null for a steady state).
 * Temperatures are always real values, so always trusted.
 */
export const HeatPointProbeSchema = Schema.Struct({
  at: Vec3Schema,
  pinned,
  method: Schema.Literals(["interpolated", "nearest-node"]),
  distance: Schema.optionalKey(Schema.Finite),
  note: Schema.optionalKey(Schema.String),
  region: Schema.String,
  temperature: Schema.Finite,
  heatFlux: Schema.Finite,
  time: Schema.NullOr(Schema.Finite),
  units: HeatProbeUnitsSchema,
  trusted: Schema.Literal(true),
}).annotate({ identifier: "HeatPointProbe" })
export type HeatPointProbe = typeof HeatPointProbeSchema.Type

/** A heat run's temperatures and heat flux over faces. */
export const HeatRegionProbeSchema = Schema.Struct({
  faces: Schema.Array(FaceIdSchema),
  pinned,
  nodes: Schema.Finite,
  temperature: Schema.Struct({ ...StatsFields, maxAt: Vec3Schema }),
  heatFlux: Schema.Struct({ ...StatsFields, maxAt: Vec3Schema }),
  time: Schema.NullOr(Schema.Finite),
  note: Schema.String,
  units: HeatProbeUnitsSchema,
  trusted: Schema.Literal(true),
}).annotate({ identifier: "HeatRegionProbe" })
export type HeatRegionProbe = typeof HeatRegionProbeSchema.Type

export const ProbeResultSchema = Schema.Union([
  PointProbeSchema,
  RegionProbeSchema,
  HeatPointProbeSchema,
  HeatRegionProbeSchema,
]).annotate({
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
// results.list

/** One column of a results.list table: its key, its header in words and its unit ("" for none). */
export const ListColumnSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  unit: Schema.String,
}).annotate({ identifier: "ListColumn" })
export type ListColumn = typeof ListColumnSchema.Type

/** A cell: a number, a yes/no (the trusted column), or null where there is no value. */
const ListCellSchema = Schema.Union([Schema.Finite, Schema.Boolean, Schema.Null])

const ListedFields = {
  /** "path": points along a line; "target": the nodes of faces; "section": the cut face. */
  over: Schema.Literals(["path", "target", "section"]),
  columns: Schema.Array(ListColumnSchema),
  /** How many rows; also the CSV's lines after the header. */
  count: Schema.Finite,
  /** Short sentences: rows outside the part, rows whose stress is not trusted. */
  notes: Schema.Array(Schema.String),
}

/**
 * results.list: a table with units in its header, as rows of cells (json) or CSV text whose first
 * line is the header ("distance (mm)", "von Mises (MPa)", ...).
 */
export const ResultsListedSchema = Schema.Union([
  Schema.Struct({
    ...ListedFields,
    format: Schema.Literal("json"),
    rows: Schema.Array(Schema.Array(ListCellSchema)),
  }),
  Schema.Struct({ ...ListedFields, format: Schema.Literal("csv"), csv: Schema.String }),
]).annotate({ identifier: "ResultsListed" })
export type ResultsListed = typeof ResultsListedSchema.Type

// ---------------------------------------------------------------------------------------------
// study.sweep

const SweepValueSchema = Schema.Union([Schema.String, Schema.Finite])

/**
 * How a row's numbers were made: solved; the study's up-to-date run reused (the same value); or,
 * in a linear static study with one load, another row's run scaled by `factor` (the load's ratio).
 */
export const SweepBasisSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("solved") }),
  Schema.Struct({ kind: Schema.Literal("reused") }),
  Schema.Struct({ kind: Schema.Literal("scaled"), from: SweepValueSchema, factor: Schema.Finite }),
]).annotate({ identifier: "SweepBasis" })
export type SweepBasis = typeof SweepBasisSchema.Type

export const SweepRowSchema = Schema.Union([
  Schema.Struct({
    value: SweepValueSchema,
    ok: Schema.Literal(true),
    metrics: ResultMetricsSchema,
    headline: Schema.String,
    basis: SweepBasisSchema,
  }),
  Schema.Struct({
    value: SweepValueSchema,
    ok: Schema.Literal(false),
    error: LoadpathErrorReplyJsonSchema,
  }),
]).annotate({ identifier: "SweepRow" })
export type SweepRow = typeof SweepRowSchema.Type

/** The sweep row for one value that ran: its numbers, from `basis`. */
export const sweepRow = (
  value: string | number,
  summary: ResultSummary,
  basis: SweepBasis,
): SweepRow => ({
  value,
  ok: true,
  metrics: metricsOf(summary),
  headline: summary.verdict.headline,
  basis,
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

/** results.export: the file written, its format and size. */
export const ResultsExportedSchema = Schema.Struct({
  path: Schema.String,
  format: Schema.Literals(RESULT_EXPORT_FORMATS),
  bytes: Schema.Finite,
  /** gif: how many frames loop (one deformation cycle). */
  frames: Schema.optionalKey(Schema.Finite),
  /** One short sentence on what the file holds and what opens it. */
  note: Schema.String,
}).annotate({ identifier: "ResultsExported" })
export type ResultsExported = typeof ResultsExportedSchema.Type

/**
 * diagnostics.report: a draft issue, never filed. `url` opens the tracker's new-issue page with the
 * title and body filled in; a body too long for a link is written to `file` instead, and the link
 * then asks for that file to be pasted in.
 */
export const IssueDraftSchema = Schema.Struct({
  title: Schema.String,
  /** Markdown, already free of home paths, the user name and token contents. */
  body: Schema.String,
  url: Schema.String,
  file: Schema.NullOr(Schema.String),
  /** Files for the person to attach by hand: the part's STEP file, only when asked for. */
  attach: Schema.Array(Schema.String),
}).annotate({ identifier: "IssueDraft" })
export type IssueDraft = typeof IssueDraftSchema.Type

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

/**
 * study.copy: the copy written and opened, what came over and, in words, what its type left out
 * ("Force-1, force 500 N on face.top, −Z: a frequency study does not use loads.").
 */
export const StudyCopiedSchema = Schema.Struct({
  path: Schema.String,
  name: Schema.String,
  analysis: Schema.Literals(ANALYSIS_TYPES),
  /** The supports, loads and mesh controls the copy kept, by label. */
  kept: Schema.Array(Schema.String),
  /** One sentence per item or criterion left out, and why. */
  dropped: Schema.Array(Schema.String),
  problems: ProblemsSchema,
}).annotate({ identifier: "StudyCopied" })
export type StudyCopied = typeof StudyCopiedSchema.Type

/** study.sample: the sample's files, as copied into the study folder, and the study now open. */
export const SampleOpenedSchema = Schema.Struct({
  sample: SampleNameSchema,
  /** The part's copy in the study folder. */
  step: Schema.String,
  /** The ready-to-run study's copy, now the open study's file; null when the sample is a part. */
  study: Schema.NullOr(Schema.String),
  problems: ProblemsSchema,
}).annotate({ identifier: "SampleOpened" })
export type SampleOpened = typeof SampleOpenedSchema.Type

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
  cancelled: Schema.Literals(["run", "sweep", "converge"]),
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
  /** With propose: the proposal now waiting for the person (dryRun is true: nothing changed). */
  proposal: Schema.optionalKey(ProposalRefSchema),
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
export const ViewSettingsSchema = Schema.Struct(VIEW_SHOWN_FIELDS).annotate({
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
  readonly "selection.confirm": typeof AppliedSchema
  readonly "material.assign": typeof AppliedSchema
  readonly "support.add": typeof AppliedSchema
  readonly "load.add": typeof AppliedSchema
  readonly "mesh.set": typeof AppliedSchema
  readonly "mesh.refine": typeof AppliedSchema
  readonly "study.set": typeof AppliedSchema
  readonly "study.goal": typeof AppliedSchema
  readonly "item.update": typeof AppliedSchema
  readonly "item.remove": typeof AppliedSchema
  readonly "item.suppress": typeof AppliedSchema
  readonly "contact.set": typeof AppliedSchema
  readonly "connector.add": typeof AppliedSchema
  readonly "thermal.add": typeof AppliedSchema
  readonly "shell.set": typeof AppliedSchema
  readonly "beam.set": typeof AppliedSchema
  readonly "body.idealise": typeof AppliedSchema
  readonly "geometry.query": typeof GeometryQueryResultSchema
  readonly "material.search": typeof MaterialsFoundSchema
  readonly "study.check": typeof StudyCheckedSchema
  readonly "study.run": typeof RunAnsweredSchema
  readonly "mesh.generate": typeof MeshGeneratedSchema
  readonly "results.summary": typeof ResultSummarySchema
  readonly "results.probe": typeof ProbeResultSchema
  readonly "results.render": typeof RenderResultSchema
  readonly "results.list": typeof ResultsListedSchema
  readonly "results.compare": typeof RunComparisonSchema
  readonly "results.export": typeof ResultsExportedSchema
  readonly "study.sweep": typeof SweepResultSchema
  readonly "study.converge": typeof ResultSummarySchema
  readonly "report.export": typeof ReportResultSchema
  readonly "study.save": typeof SavedSchema
  readonly "study.open": typeof OpenedSchema
  readonly "study.copy": typeof StudyCopiedSchema
  readonly "study.sample": typeof SampleOpenedSchema
  readonly "history.undo": typeof HistoryMoveSchema
  readonly "history.redo": typeof HistoryMoveSchema
  readonly "agents.pause": typeof AgentsStateSchema
  readonly "standards.use": typeof StandardsSnapshotSchema
  readonly "study.cancel": typeof CancelledSchema
  readonly "study.follow": typeof FollowStateSchema
  readonly "study.apply": typeof StudyAppliedSchema
  readonly "proposal.accept": typeof StudyAppliedSchema
  readonly "proposal.reject": typeof ProposalSnapshotSchema
  readonly "view.focus": typeof ViewFocusedSchema
  readonly "view.set": typeof ViewSettingsSetSchema
  readonly "selection.set": typeof SelectionShownSchema
  readonly "markup.add": typeof MarkupChangedSchema
  readonly "markup.list": typeof MarkupsListedSchema
  readonly "markup.reply": typeof MarkupChangedSchema
  readonly "markup.resolve": typeof MarkupChangedSchema
  readonly "markup.reject": typeof MarkupChangedSchema
  readonly "markup.reopen": typeof MarkupChangedSchema
  readonly "diagnostics.report": typeof IssueDraftSchema
  readonly "tab.list": typeof TabsViewSchema
  readonly "tab.open": typeof TabsViewSchema
  readonly "tab.switch": typeof TabsViewSchema
  readonly "tab.close": typeof TabsViewSchema
  readonly "tab.reopen": typeof TabsViewSchema
  readonly "tab.move": typeof TabsViewSchema
  readonly "project.list": typeof ProjectsViewSchema
  readonly "project.open": typeof TabsViewSchema
  readonly "project.create": typeof ProjectMadeSchema
  readonly "project.rename": typeof ProjectMadeSchema
  readonly "project.duplicate": typeof ProjectMadeSchema
  readonly "project.delete": typeof ProjectsViewSchema
  readonly "app.update": typeof UpdateViewSchema
}

export const COMMAND_VALUE_SCHEMAS: CommandValueSchemas = {
  "geometry.import": ImportedSchema,
  "geometry.heal": HealedSchema,
  "study.new": AppliedSchema,
  "selection.name": AppliedSchema,
  "selection.remove": AppliedSchema,
  "selection.confirm": AppliedSchema,
  "material.assign": AppliedSchema,
  "support.add": AppliedSchema,
  "load.add": AppliedSchema,
  "mesh.set": AppliedSchema,
  "mesh.refine": AppliedSchema,
  "study.set": AppliedSchema,
  "study.goal": AppliedSchema,
  "item.update": AppliedSchema,
  "item.remove": AppliedSchema,
  "item.suppress": AppliedSchema,
  "contact.set": AppliedSchema,
  "connector.add": AppliedSchema,
  "thermal.add": AppliedSchema,
  "shell.set": AppliedSchema,
  "beam.set": AppliedSchema,
  "body.idealise": AppliedSchema,
  "geometry.query": GeometryQueryResultSchema,
  "material.search": MaterialsFoundSchema,
  "study.check": StudyCheckedSchema,
  "study.run": RunAnsweredSchema,
  "mesh.generate": MeshGeneratedSchema,
  "results.summary": ResultSummarySchema,
  "results.probe": ProbeResultSchema,
  "results.render": RenderResultSchema,
  "results.list": ResultsListedSchema,
  "results.compare": RunComparisonSchema,
  "results.export": ResultsExportedSchema,
  "study.sweep": SweepResultSchema,
  "study.converge": ResultSummarySchema,
  "report.export": ReportResultSchema,
  "study.save": SavedSchema,
  "study.open": OpenedSchema,
  "study.copy": StudyCopiedSchema,
  "study.sample": SampleOpenedSchema,
  "history.undo": HistoryMoveSchema,
  "history.redo": HistoryMoveSchema,
  "agents.pause": AgentsStateSchema,
  "standards.use": StandardsSnapshotSchema,
  "study.cancel": CancelledSchema,
  "study.follow": FollowStateSchema,
  "study.apply": StudyAppliedSchema,
  "proposal.accept": StudyAppliedSchema,
  "proposal.reject": ProposalSnapshotSchema,
  "view.focus": ViewFocusedSchema,
  "view.set": ViewSettingsSetSchema,
  "selection.set": SelectionShownSchema,
  "markup.add": MarkupChangedSchema,
  "markup.list": MarkupsListedSchema,
  "markup.reply": MarkupChangedSchema,
  "markup.resolve": MarkupChangedSchema,
  "markup.reject": MarkupChangedSchema,
  "markup.reopen": MarkupChangedSchema,
  "diagnostics.report": IssueDraftSchema,
  "tab.list": TabsViewSchema,
  "tab.open": TabsViewSchema,
  "tab.switch": TabsViewSchema,
  "tab.close": TabsViewSchema,
  "tab.reopen": TabsViewSchema,
  "tab.move": TabsViewSchema,
  "project.list": ProjectsViewSchema,
  "project.open": TabsViewSchema,
  "project.create": ProjectMadeSchema,
  "project.rename": ProjectMadeSchema,
  "project.duplicate": ProjectMadeSchema,
  "project.delete": ProjectsViewSchema,
  "app.update": UpdateViewSchema,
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
