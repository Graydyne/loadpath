import { Result, Schema } from "effect"
import { type CommandName, RENDER_FIELDS, RENDER_VIEWS, SweepParameterSchema } from "./commands"
import { issueToError } from "./decode"
import { type LoadpathError, LoadpathErrorSchema } from "./errors"
import { FaceIdSchema, ItemIdSchema, Vec3Schema } from "./geometry"
import {
  AgentsStateSchema,
  GeometryQueryResultSchema,
  ProblemSchema,
  RematchReportSchema,
  ResultSummarySchema,
} from "./results"
import { HistorySnapshotSchema } from "./snapshot"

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
  /** The history sentence without its author: "Set material al-6061-t6". */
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

export const PointProbeSchema = trust({
  at: Vec3Schema,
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
    status: Schema.Literals(["ok", "warning", "refused"]),
    badge: Schema.Literals(["green", "amber", "red"]),
    pass: Schema.NullOr(Schema.Boolean),
    minSafetyFactor: Schema.NullOr(Schema.Finite),
    peakVonMises: Schema.NullOr(Schema.Finite),
    maxDisplacement: Schema.NullOr(Schema.Finite),
    singularities: Schema.Finite,
    headline: Schema.String,
  }),
  Schema.Struct({ value: SweepValueSchema, ok: Schema.Literal(false), error: LoadpathErrorSchema }),
]).annotate({ identifier: "SweepRow" })
export type SweepRow = typeof SweepRowSchema.Type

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
  bytes: Schema.Finite,
  /** The pictures in the report: "setup", "vonMises", "displacement", "safetyFactor". */
  images: Schema.Array(Schema.String),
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
/** What study.cancel stopped. */
export const CancelledSchema = Schema.Struct({
  cancelled: Schema.Literals(["run", "sweep"]),
}).annotate({ identifier: "Cancelled" })
export type Cancelled = typeof CancelledSchema.Type

export const COMMAND_VALUE_SCHEMAS = {
  "geometry.import": ImportedSchema,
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
  "study.check": ProblemsSchema,
  "study.run": ResultSummarySchema,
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
} as const satisfies { readonly [K in CommandName]: Schema.Top }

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
  return Result.mapError(Schema.decodeUnknownResult(schema)(value), (error) => ({
    ...issueToError(error.issue, { what: `${cmd} result`, code: "UnexpectedResult" }),
    fix: "The client and the Loadpath session are probably different versions; update both to the same version.",
  }))
}
