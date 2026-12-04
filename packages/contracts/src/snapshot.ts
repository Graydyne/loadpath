import { Schema } from "effect"
import { AnalysisSettingsSchema } from "./analysis"
import { CommandSchema } from "./commands"
import {
  BoxSchema,
  EdgeInfoSchema,
  FaceInfoSchema,
  FeatureSchema,
  ITEM_KINDS,
  ItemIdSchema,
} from "./geometry"
import { ImportReportSchema } from "./import-report"
import { ProgressSchema } from "./progress"
import {
  AgentsStateSchema,
  AuthorSchema,
  ProblemSchema,
  JOB_KINDS,
  ResultSummarySchema,
} from "./results"

/*
 * StudySnapshot: everything a client needs to draw the study tree, the viewport and the results
 * panel. Plain JSON; binary payloads are referenced by blob id (GET /blob/:id). The server builds
 * it (apps/server/src/snapshot.ts) and every client decodes it at its boundary with this schema;
 * the type is derived from the schema, so the two cannot drift.
 */

/** The JSON form of a command, as history entries and items carry it. */
export const CommandJsonSchema = Schema.toEncoded(CommandSchema)

export const TARGET_STATUSES = ["ok", "needs-confirmation", "lost"] as const
export const TargetStatusSchema = Schema.Literals(TARGET_STATUSES)

export const TessellationRefSchema = Schema.Struct({
  /** float32, 3 per vertex (mm). */
  positions: Schema.String,
  /** float32, 3 per vertex (unit normals). */
  normals: Schema.String,
  /** uint32, 3 per triangle. */
  indices: Schema.String,
  /** uint32, 1 per triangle: gmsh face tag ("f12" → 12). */
  faceIds: Schema.String,
  vertices: Schema.Finite,
  triangles: Schema.Finite,
}).annotate({ identifier: "TessellationRef" })
export type TessellationRef = typeof TessellationRefSchema.Type

export const GeometrySnapshotSchema = Schema.Union([
  Schema.Struct({ status: Schema.Literal("none") }),
  Schema.Struct({ status: Schema.Literal("detached"), path: Schema.String }),
  Schema.Struct({
    status: Schema.Literal("loaded"),
    path: Schema.String,
    sha256: Schema.String,
    bbox: BoxSchema,
    bodies: Schema.Array(
      Schema.Struct({ id: Schema.String, volume: Schema.Finite, bbox: BoxSchema }),
    ),
    faces: Schema.Array(FaceInfoSchema),
    edges: Schema.Array(EdgeInfoSchema),
    features: Schema.Array(FeatureSchema),
    /** What import found wrong with the file and what it repaired (geometry.heal can fix some). */
    importReport: Schema.optionalKey(ImportReportSchema),
    /** Null only if the tessellation is not cached (e.g. geometry restored by undo after eviction). */
    tessellation: Schema.NullOr(TessellationRefSchema),
  }),
]).annotate({ identifier: "GeometrySnapshot" })
export type GeometrySnapshot = typeof GeometrySnapshotSchema.Type

export const ItemSnapshotSchema = Schema.Struct({
  id: ItemIdSchema,
  kind: Schema.Literals(ITEM_KINDS),
  /** "fixed" | "sliding" | "pinned" for supports; "force" | "pressure" | … for loads; "refine". */
  type: Schema.String,
  name: Schema.NullOr(Schema.String),
  /** What the tree and history call it: the author's name, else "Fixed-1", "Force-2", "Mesh Control-1". */
  label: Schema.String,
  /** One sentence for the tree: "Force 500 N on face.top, −Z". */
  sentence: Schema.String,
  suppressed: Schema.Boolean,
  createdBy: AuthorSchema,
  faces: Schema.Array(Schema.String),
  /** Null for gravity (no target). */
  status: Schema.NullOr(TargetStatusSchema),
  /** The command that created the item, as JSON. */
  command: CommandJsonSchema,
}).annotate({ identifier: "ItemSnapshot" })
export type ItemSnapshot = typeof ItemSnapshotSchema.Type

export const HistorySnapshotSchema = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  author: AuthorSchema,
  /** What the change did, without its author: "Added fixed support on holes.mount[*]". */
  change: Schema.String,
  /** `change` with its author, for display: "Claude (agent): Added fixed support on …". */
  sentence: Schema.String,
  cmd: CommandJsonSchema,
}).annotate({ identifier: "HistorySnapshot" })
export type HistorySnapshot = typeof HistorySnapshotSchema.Type

export const RunSnapshotSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("idle") }),
  Schema.Struct({
    state: Schema.Literal("busy"),
    kind: Schema.Literals(JOB_KINDS),
    /** Null until the job reports progress (an import or open never does). */
    progress: Schema.NullOr(ProgressSchema),
    startedAt: Schema.String,
  }),
]).annotate({ identifier: "RunSnapshot" })
export type RunSnapshot = typeof RunSnapshotSchema.Type

export const FieldRefSchema = Schema.Struct({
  blob: Schema.String,
  /** Values per skin vertex: 1 for scalars, 3 for vectors. */
  itemSize: Schema.Finite,
  /**
   * Min/max of the (magnitude of the) field over the skin. For stress fields (vonMises,
   * principal, safetyFactor) over trusted vertices only: the same numbers as the summary and the
   * rendered legend, never a singular value.
   */
  range: Schema.Tuple([Schema.Finite, Schema.Finite]),
  unit: Schema.String,
}).annotate({ identifier: "FieldRef" })
export type FieldRef = typeof FieldRefSchema.Type

export const ResultsSnapshotSchema = Schema.Struct({
  /**
   * True when these results may not describe the current study: the study changed since the run, or a
   * later run failed or was cancelled (the last good result is kept rather than cleared).
   */
  stale: Schema.Boolean,
  /**
   * Why, in one sentence, when stale: "Last run failed: …", "Last run was cancelled.", or study's
   * STALE_CHANGED. Null when not stale.
   */
  staleReason: Schema.NullOr(Schema.String),
  finishedAt: Schema.String,
  summary: ResultSummarySchema,
  /** The solved mesh's outer skin, linear triangles (6-node skin triangles split in 4). Null when refused. */
  skin: Schema.NullOr(
    Schema.Struct({
      /** float32, 3 per vertex (mm, undeformed). */
      positions: Schema.String,
      /** uint32, 3 per triangle. */
      indices: Schema.String,
      /** uint32, 1 per triangle: gmsh face tag. */
      faceIds: Schema.String,
      vertices: Schema.Finite,
      triangles: Schema.Finite,
    }),
  ),
  /** Per skin vertex, aligned with `skin.positions`. Null when refused. */
  fields: Schema.NullOr(
    Schema.Struct({
      vonMises: FieldRefSchema,
      /** Vector ux uy uz (mm). */
      displacement: FieldRefSchema,
      displacementMagnitude: FieldRefSchema,
      /** σ1 σ2 σ3 (MPa). */
      principal: FieldRefSchema,
      /** yield / von Mises, capped at 1000; null when the material has no yield strength. */
      safetyFactor: Schema.NullOr(FieldRefSchema),
      /** uint8: 1 where the stress is trusted, 0 inside an excluded singular region. */
      trusted: FieldRefSchema,
    }),
  ),
}).annotate({ identifier: "ResultsSnapshot" })
export type ResultsSnapshot = typeof ResultsSnapshotSchema.Type

/** A named set as the snapshot shows it. */
export const SelectionSnapshotSchema = Schema.Struct({
  name: Schema.String,
  /** Who last named this set. */
  createdBy: AuthorSchema,
  status: TargetStatusSchema,
  members: Schema.Array(
    Schema.Struct({ label: Schema.String, faces: Schema.Array(Schema.String) }),
  ),
}).annotate({ identifier: "SelectionSnapshot" })
export type SelectionSnapshot = typeof SelectionSnapshotSchema.Type

/**
 * Names one session. A restarted server is a new session whose versions count from 0 again, so a
 * version orders snapshots only within its session (`snapshotOrder`).
 */
export const SessionIdSchema = Schema.NonEmptyString.pipe(Schema.brand("SessionId"))
export type SessionId = typeof SessionIdSchema.Type

export const StudySnapshotSchema = Schema.Struct({
  /** The session this snapshot is of. */
  session: SessionIdSchema,
  /**
   * Increments on every change to anything in the snapshot, within `session`. Compare snapshots
   * with `snapshotOrder`, never with `<` on this number.
   */
  version: Schema.Finite,
  /**
   * Names the study as it is now (its setup, not the run or the agents). Undoing back to an earlier
   * study gives that study's revision again.
   */
  revision: Schema.Finite,
  /**
   * The revision that the study file holds (or the empty study a session starts with); null when
   * no state in history matches the file, as after restoring unsaved changes.
   */
  savedRevision: Schema.NullOr(Schema.Finite),
  name: Schema.NullOr(Schema.String),
  /** The *.loadpath.json file this study was opened from or saved to. */
  file: Schema.NullOr(Schema.String),
  geometry: GeometrySnapshotSchema,
  selections: Schema.Array(SelectionSnapshotSchema),
  material: Schema.NullOr(
    Schema.Struct({
      id: Schema.NullOr(Schema.String),
      name: Schema.String,
      /** MPa */
      E: Schema.Finite,
      nu: Schema.Finite,
      /** tonne/mm³ */
      density: Schema.Finite,
      /** MPa */
      yield: Schema.NullOr(Schema.Finite),
      printed: Schema.Boolean,
      /** Who assigned it. */
      createdBy: AuthorSchema,
    }),
  ),
  items: Schema.Array(ItemSnapshotSchema),
  mesh: Schema.Struct({
    /** "auto" | "coarse" | "medium" | "fine" | "2 mm" */
    size: Schema.String,
    /** Global element size of the last run, mm; null before a run. */
    lastGlobalSize: Schema.NullOr(Schema.Finite),
  }),
  /** The analysis type, its settings and its own pass/fail criteria. */
  analysis: AnalysisSettingsSchema,
  problems: Schema.Array(ProblemSchema),
  history: Schema.Array(HistorySnapshotSchema),
  canUndo: Schema.Boolean,
  canRedo: Schema.Boolean,
  run: RunSnapshotSchema,
  results: Schema.NullOr(ResultsSnapshotSchema),
  /** Largest study.sweep the session accepts. */
  sweepLimit: Schema.Finite,
  /**
   * The label the next unnamed item of each kind will get ("Fixed-3"), from the same counters the
   * add commands use, so a UI can show it before the item exists.
   */
  nextLabels: Schema.Struct({
    support: Schema.Struct({ fixed: Schema.String, sliding: Schema.String, pinned: Schema.String }),
    load: Schema.Struct({
      force: Schema.String,
      pressure: Schema.String,
      gravity: Schema.String,
      bearing: Schema.String,
      remote: Schema.String,
    }),
    refine: Schema.String,
  }),
  /** Whether agents are paused, and the agents on live connections. */
  agents: AgentsStateSchema,
}).annotate({ identifier: "StudySnapshot" })
export type StudySnapshot = typeof StudySnapshotSchema.Type

/** Whether the study has changes its file does not hold: close and quit ask to save them. */
export const hasUnsavedChanges = (
  snapshot: Pick<StudySnapshot, "revision" | "savedRevision">,
): boolean => snapshot.revision !== snapshot.savedRevision

/** How a snapshot that arrived relates to the one a client holds. */
export type SnapshotOrder = "newer" | "same" | "older" | "other-session"

/**
 * The one comparison of snapshots. Versions only order snapshots of one session: one from another
 * session (the server restarted) is never "older", whatever its version says.
 */
export const snapshotOrder = (
  held: Pick<StudySnapshot, "session" | "version">,
  arrived: Pick<StudySnapshot, "session" | "version">,
): SnapshotOrder =>
  held.session !== arrived.session
    ? "other-session"
    : arrived.version > held.version
      ? "newer"
      : arrived.version === held.version
        ? "same"
        : "older"
