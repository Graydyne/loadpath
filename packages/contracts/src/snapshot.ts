import { Effect, Schema } from "effect"
import { AgentFoldersSchema } from "./agent-folders"
import { AnalysisSettingsSchema } from "./analysis"
import { DesignStateSchema } from "./candidates"
import {
  CONTACT_KINDS,
  CommandSchema,
  LOAD_KINDS,
  PROPOSAL_STATES,
  ProposalIdSchema,
  SUPPORT_KINDS,
} from "./commands"
import {
  BoxSchema,
  EdgeInfoSchema,
  FaceInfoSchema,
  FeatureSchema,
  INTERFACE_SHAPES,
  ITEM_KINDS,
  InterfaceIdSchema,
  ItemIdSchema,
  UpAxisSchema,
  Vec3Schema,
} from "./geometry"
import { ImportReportSchema } from "./import-report"
import { DeclaredUnitSchema, LengthUnitSchema } from "./length-units"
import { IntentLineSchema } from "./intent-lines"
import { MarkupSnapshotSchema } from "./markups"
import { MeshSummarySchema } from "./mesh-preview"
import { ProgressSchema } from "./progress"
import { StandardsSnapshotSchema } from "./standards"
import {
  AgentsStateSchema,
  FollowStateSchema,
  AuthorSchema,
  PersonSchema,
  ProblemSchema,
  JOB_KINDS,
  ResultSummarySchema,
  RunComparisonSchema,
  SuggestedFixSchema,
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
      Schema.Struct({
        id: Schema.String,
        /** What a selector calls it ("body2"); never shown to a person. */
        handle: Schema.String,
        /** Its name in the CAD file, when it has one. */
        name: Schema.NullOr(Schema.String),
        /** Plain words for it: its CAD name ("the bracket"), or "the larger body". */
        words: Schema.String,
        volume: Schema.Finite,
        bbox: BoxSchema,
        centroid: Vec3Schema,
        faces: Schema.Array(Schema.String),
        /** The material it is solved with: its own (`own`), or the study's default; null for none. */
        material: Schema.NullOr(Schema.Struct({ name: Schema.String, own: Schema.Boolean })),
      }),
    ),
    faces: Schema.Array(FaceInfoSchema),
    edges: Schema.Array(EdgeInfoSchema),
    features: Schema.Array(FeatureSchema),
    /** Which model axis the view treats as up (study.set up); the geometry keeps its own axes. */
    up: UpAxisSchema,
    /** What import found wrong with the file and what it repaired (geometry.heal can fix some). */
    importReport: Schema.optionalKey(ImportReportSchema),
    /** The length unit the file declares (null: it names none); absent when it was not read. */
    declaredUnit: Schema.optionalKey(DeclaredUnitSchema),
    /** The unit its lengths were read in instead, when geometry.import asked for one. */
    readAs: Schema.optionalKey(LengthUnitSchema),
    /** Null only if the tessellation is not cached (e.g. geometry restored by undo after eviction). */
    tessellation: Schema.NullOr(TessellationRefSchema),
  }),
]).annotate({ identifier: "GeometrySnapshot" })
export type GeometrySnapshot = typeof GeometrySnapshotSchema.Type

/**
 * What a re-import left unsettled about a target, for the tree and the confirm panel: what it was
 * on in words, and the faces it could be on now (the best guess first; none when it is lost).
 * Null when the target is settled.
 */
export const TargetReviewSchema = Schema.NullOr(
  Schema.Struct({
    was: Schema.String,
    candidates: Schema.Array(
      Schema.Struct({ faces: Schema.Array(Schema.String), score: Schema.Finite }),
    ),
  }),
).annotate({ identifier: "TargetReview" })
export type TargetReview = typeof TargetReviewSchema.Type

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
  /**
   * The same sentence in place words only, for reports and anything a reviewer reads: no set name,
   * selector or face id ("Fixed support on the left hole in the base and the right hole in the base").
   */
  plain: Schema.String,
  suppressed: Schema.Boolean,
  createdBy: AuthorSchema,
  faces: Schema.Array(Schema.String),
  /** Null for gravity (no target). */
  status: Schema.NullOr(TargetStatusSchema),
  review: TargetReviewSchema,
  /** The command that created the item, as JSON. */
  command: CommandJsonSchema,
  /**
   * The unit vector a load with a direction acts along now, with a reference ("normal to",
   * "along") resolved on the current geometry. Absent for pressure, supports, mesh controls and a
   * reference that does not resolve.
   */
  direction: Schema.optionalKey(Vec3Schema),
}).annotate({ identifier: "ItemSnapshot" })
export type ItemSnapshot = typeof ItemSnapshotSchema.Type

export const CONNECTION_STATUSES = ["default", "proposed", "set", "unconfirmed"] as const

/**
 * Where two bodies meet and what solves there, derived each time from the geometry and the study
 * (never stored): a default with its reason, a proposal to confirm, or a contact item that set it.
 */
export const ConnectionViewSchema = Schema.Struct({
  interface: InterfaceIdSchema,
  /** The two bodies in words. */
  between: Schema.Tuple([Schema.String, Schema.String]),
  /** The two bodies by handle, for a command that sets the pair. */
  handles: Schema.Tuple([Schema.String, Schema.String]),
  shape: Schema.Literals(INTERFACE_SHAPES),
  status: Schema.Literals(CONNECTION_STATUSES),
  /** How the pair solves; null while unconfirmed. */
  kind: Schema.NullOr(Schema.Literals(CONTACT_KINDS)),
  /** The command a confirmation sends. */
  proposal: Schema.NullOr(SuggestedFixSchema),
  /** The kinds a person can set on this pair in this build. */
  fits: Schema.Array(Schema.Literals(CONTACT_KINDS)),
  /** One plain sentence. */
  reason: Schema.String,
  /** How far apart the two sides are, mm: 0 touching, negative where they overlap. */
  distance: Schema.Finite,
  /** The contact item that set it. */
  item: Schema.NullOr(ItemIdSchema),
  /** The friction coefficient its contact item gave; null for none (frictionless) or no item. */
  friction: Schema.NullOr(Schema.Finite),
  /** Each side's faces, for the viewport to tint. */
  faces: Schema.Tuple([Schema.Array(Schema.String), Schema.Array(Schema.String)]),
}).annotate({ identifier: "ConnectionView" })
export type ConnectionView = typeof ConnectionViewSchema.Type

const HistorySnapshotStruct = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  author: AuthorSchema,
  /** What the change did, without its author: "Added fixed support on the 8 bolt holes around the large bore". */
  change: Schema.String,
  /** `change` with its author, for display: "Claude (agent): Added fixed support on …". */
  sentence: Schema.String,
  cmd: CommandJsonSchema,
  /** The person who accepted it, when an agent proposed it. */
  approvedBy: Schema.optionalKey(PersonSchema),
})
// Interfaces, so the study snapshot's inferred type stays short enough to emit.
export interface HistorySnapshot extends Readonly<typeof HistorySnapshotStruct.Type> {}
export interface HistorySnapshotJson extends Readonly<typeof HistorySnapshotStruct.Encoded> {}
export const HistorySnapshotSchema: Schema.Codec<HistorySnapshot, HistorySnapshotJson> =
  HistorySnapshotStruct.annotate({ identifier: "HistorySnapshot" })

/**
 * What one history.undo or history.redo would move, oldest first (several changes for a
 * study.apply); null when nothing can move.
 */
export const HistoryStepSchema: Schema.Codec<
  readonly HistorySnapshot[] | null,
  readonly HistorySnapshotJson[] | null
> = Schema.NullOr(Schema.Array(HistorySnapshotSchema)).annotate({ identifier: "HistoryStep" })

/** Which proposal study.apply with propose made, and the snapshot version that first shows it. */
export const ProposalRefSchema = Schema.Struct({
  id: ProposalIdSchema,
  version: Schema.Finite,
}).annotate({ identifier: "ProposalRef" })
export type ProposalRef = typeof ProposalRefSchema.Type

/**
 * Where a proposal is. Only a pending one can be answered; the others say how it ended until the
 * next proposal replaces it.
 */
export const ProposalStatusSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("pending") }),
  Schema.Struct({ state: Schema.Literal("accepted"), by: PersonSchema }),
  Schema.Struct({
    state: Schema.Literal("rejected"),
    by: PersonSchema,
    /** The person's reason, for the agent; null when they gave none. */
    reason: Schema.NullOr(Schema.String),
  }),
  /** The setup changed before the person answered, so it was dropped unapplied. */
  Schema.Struct({ state: Schema.Literal("stale") }),
]).annotate({ identifier: "ProposalStatus" })
export type ProposalStatus = typeof ProposalStatusSchema.Type

// Every state the proposal.changed event names has a case here.
PROPOSAL_STATES satisfies readonly ProposalStatus["state"][]

/** The session's latest proposal: what it would change, and where it is. */
export const ProposalSnapshotSchema = Schema.Struct({
  id: ProposalIdSchema,
  /** The agent that proposed it. */
  by: AuthorSchema,
  at: Schema.String,
  /** The snapshot version that first showed it. */
  version: Schema.Finite,
  /** The study revision it was made against: it can be accepted only while the study is that one. */
  revision: Schema.Finite,
  /** The setup commands, as the agent sent them: accepting applies exactly these. */
  commands: Schema.Array(CommandJsonSchema),
  /** What each command would do, in words, in order. */
  changes: Schema.Array(Schema.String),
  /** The supports, loads and refinements it adds or changes, as they would be: drawn as ghosts. */
  items: Schema.Array(ItemSnapshotSchema),
  /** The setup in words as it would be (study.check's intent of the proposed study). */
  intent: Schema.Array(IntentLineSchema),
  /** study.check of the proposed study. */
  problems: Schema.Array(ProblemSchema),
  status: ProposalStatusSchema,
}).annotate({ identifier: "ProposalSnapshot" })
export type ProposalSnapshot = typeof ProposalSnapshotSchema.Type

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

/** A heat solve's fields on the result skin. */
export const HeatFieldsSchema = Schema.Struct({
  temperature: FieldRefSchema,
  heatFlux: FieldRefSchema,
  time: Schema.NullOr(Schema.Finite),
}).annotate({ identifier: "HeatFields" })
export type HeatFields = typeof HeatFieldsSchema.Type

/** Blob ids of the solved volume: every node, the C3D10 elements and nodal fields. */
export const VolumeRefSchema = Schema.Struct({
  /** float32, 3 per node (mm, undeformed). */
  positions: Schema.String,
  /** uint32, 10 per element: 4 corners, then the mid-edge nodes 12 23 31 14 24 34. */
  elements: Schema.String,
  nodes: Schema.Finite,
  elementCount: Schema.Finite,
  /** float32 per node (MPa). */
  vonMises: Schema.String,
  /** float32 per node (MPa): the largest von Mises of the node's elements, not averaged. */
  vonMisesElement: Schema.String,
  /** float32 per node: the error indicator, a ratio. */
  error: Schema.String,
  /** float32, 3 per node (mm). */
  displacement: Schema.String,
  /** float32 per node (mm). */
  displacementMagnitude: Schema.String,
  /** float32 per node; null when the material has no yield strength. */
  safetyFactor: Schema.NullOr(Schema.String),
  /** float32, 3 per node (MPa): P1, P2, P3; null in runs saved before it was published. */
  principal: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** uint8 per node: 1 where the stress is trusted. */
  trusted: Schema.String,
  /** float32 per node: equivalent plastic strain, %; absent on a run without plasticity. */
  plasticStrain: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "VolumeRef" })
export type VolumeRef = typeof VolumeRefSchema.Type

/**
 * The mesh of the setup on its own (mesh.generate), drawn before any results: its outer skin and
 * each skin vertex's element quality (the worst element there), for "Show mesh" and the mesh
 * quality plot.
 */
export const MeshPreviewSnapshotSchema = Schema.Struct({
  summary: MeshSummarySchema,
  /**
   * True once the setup changed in a way that meshes differently (mesh settings, refinements,
   * the part): the picture is of an older mesh, and a run will mesh again.
   */
  stale: Schema.Boolean,
  skin: Schema.Struct({
    /** float32, 3 per vertex (mm). */
    positions: Schema.String,
    /** uint32, 3 per triangle. */
    indices: Schema.String,
    /** uint32, 1 per triangle: gmsh face tag. */
    faceIds: Schema.String,
    vertices: Schema.Finite,
    triangles: Schema.Finite,
  }),
  /** float32 per skin vertex: the lowest quality (SICN) of the elements meeting there. */
  quality: FieldRefSchema,
}).annotate({ identifier: "MeshPreviewSnapshot" })
export type MeshPreviewSnapshot = typeof MeshPreviewSnapshotSchema.Type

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
      /** Element (unaveraged) von Mises, MPa: the largest of the elements' own stresses there. */
      vonMisesElement: FieldRefSchema,
      /** The error indicator, a ratio: where the mesh is too coarse for the stress. */
      error: FieldRefSchema,
      /** Vector ux uy uz (mm). */
      displacement: FieldRefSchema,
      displacementMagnitude: FieldRefSchema,
      /** σ1 σ2 σ3 (MPa). */
      principal: FieldRefSchema,
      /** yield / von Mises, capped at 1000; null when the material has no yield strength. */
      safetyFactor: Schema.NullOr(FieldRefSchema),
      /** uint8: 1 where the stress is trusted, 0 inside an excluded singular region. */
      trusted: FieldRefSchema,
      /** Equivalent plastic strain, % (the legend's unit); absent on a run without plasticity. */
      plasticStrain: Schema.optionalKey(FieldRefSchema),
      /** A fatigue run's Miner's sum of the required cycles; absent or null for any other run. */
      damage: Schema.optionalKey(Schema.NullOr(FieldRefSchema)),
    }),
  ),
  /**
   * The solved volume mesh, for section views: every node and the C3D10 elements, with nodal
   * fields. A client loads it only to draw a section. Absent or null when there is none (a
   * refused run, the in-browser demo).
   */
  volume: Schema.optionalKey(Schema.NullOr(VolumeRefSchema)),
  /**
   * Per skin vertex, for a run that solved heat (thermal, transient thermal, thermal stress):
   * temperature (°C) and the heat flux's magnitude (W/m²), with the instant they show (s; null
   * for a steady state). Absent or null when the run solved no heat. A thermal run has these and
   * no `fields`.
   */
  heat: Schema.optionalKey(Schema.NullOr(HeatFieldsSchema)),
}).annotate({ identifier: "ResultsSnapshot" })
export type ResultsSnapshot = typeof ResultsSnapshotSchema.Type

/**
 * The previous run as the snapshot shows it: its own blobs (null when they were dropped to save
 * memory) and how the last run compares with it.
 */
const PreviousResultsStruct = Schema.Struct({
  finishedAt: Schema.String,
  summary: ResultSummarySchema,
  skin: ResultsSnapshotSchema.fields.skin,
  fields: ResultsSnapshotSchema.fields.fields,
  comparison: RunComparisonSchema,
})
// Interfaces, so the study snapshot's inferred type stays short enough to emit.
export interface PreviousResultsSnapshot extends Readonly<typeof PreviousResultsStruct.Type> {}
interface PreviousResultsSnapshotJson extends Readonly<typeof PreviousResultsStruct.Encoded> {}
export const PreviousResultsSnapshotSchema: Schema.Codec<
  PreviousResultsSnapshot,
  PreviousResultsSnapshotJson
> = PreviousResultsStruct.annotate({ identifier: "PreviousResultsSnapshot" })

/** A named set as the snapshot shows it. */
export const SelectionSnapshotSchema = Schema.Struct({
  name: Schema.String,
  /** Who last named this set. */
  createdBy: AuthorSchema,
  status: TargetStatusSchema,
  review: TargetReviewSchema,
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

const StudySnapshotStruct = Schema.Struct({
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
  /** How the bodies meet, one per interface; empty for one body. */
  connections: Schema.Array(ConnectionViewSchema),
  mesh: Schema.Struct({
    /** "auto" | "coarse" | "fine" | "2 mm" */
    size: Schema.String,
    /** Global element size of the last run, mm; null before a run. */
    lastGlobalSize: Schema.NullOr(Schema.Finite),
    /** The mesh mesh.generate made (or the last run meshed first); null before one. */
    generated: Schema.NullOr(MeshPreviewSnapshotSchema),
  }),
  /** The analysis type, its settings and its own pass/fail criteria. */
  analysis: AnalysisSettingsSchema,
  problems: Schema.Array(ProblemSchema),
  history: Schema.Array(HistorySnapshotSchema),
  canUndo: Schema.Boolean,
  canRedo: Schema.Boolean,
  /**
   * The changes one history.undo would take back, oldest first (several for a study.apply), so a
   * client can say "Undo added force 500 N on the top of the base (Claude)" before it is pressed. Null exactly when `canUndo`
   * is false.
   */
  undoNext: HistoryStepSchema,
  /** The changes one history.redo would replay, oldest first; null exactly when `canRedo` is false. */
  redoNext: HistoryStepSchema,
  run: RunSnapshotSchema,
  results: Schema.NullOr(ResultsSnapshotSchema),
  /**
   * The run before the last one, kept so the two can be compared (results.compare): its blobs,
   * and how it compares. Absent or null when there is none (first run, or it was dropped to save
   * memory, which `comparison` then still describes when only the fields were dropped).
   */
  previousResults: Schema.optionalKey(Schema.NullOr(PreviousResultsSnapshotSchema)),
  /**
   * Why the results saved with the study were not opened with it (a damaged file, another
   * version of the part), in plain words with what to do; absent when there is nothing to say.
   */
  resultsNote: Schema.optionalKey(Schema.String),
  /**
   * How the study keeps up with its part's file (study.follow): a change on disk not yet read is
   * offered as "re-import and re-run". Absent from a snapshot built outside a session.
   */
  follow: Schema.optionalKey(FollowStateSchema),
  /**
   * The design loop (study.goal): the goal, every candidate judged against it and the study's
   * criteria now, and the best eligible one. Absent while the study has no goal.
   */
  design: Schema.optionalKey(DesignStateSchema),
  /** Largest study.sweep the session accepts. */
  sweepLimit: Schema.Finite,
  /**
   * The label the next unnamed item of each kind will get ("Fixed-3"), from the same counters the
   * add commands use, so a UI can show it before the item exists.
   */
  nextLabels: Schema.Struct({
    support: Schema.Record(Schema.Literals(SUPPORT_KINDS), Schema.String),
    load: Schema.Record(Schema.Literals(LOAD_KINDS), Schema.String),
    refine: Schema.String,
  }),
  /** Whether agents are paused, and the agents on live connections. */
  agents: AgentsStateSchema,
  /** Which folders agents may read from and write to (agentFoldersLine says it in one line). */
  agentFolders: AgentFoldersSchema,
  /** Review notes beside the study (never part of it), open first, each placed on the part now. */
  markups: Schema.Array(MarkupSnapshotSchema),
  /** The latest setup change an agent proposed, waiting for the person or how it ended. */
  proposal: Schema.NullOr(ProposalSnapshotSchema),
  /**
   * The company standards in force (loadpath.standards.json): their rules, which the study's
   * checks and verdict follow, or why none apply; and what changed since the study file.
   */
  standards: StandardsSnapshotSchema,
}).annotate({ identifier: "StudySnapshot" })

/**
 * The snapshot's schema under a name of its own: an interface is referred to by name wherever it
 * is used (rpc.ts, client types), where the struct's inferred type would be spelled out in full
 * and outgrow what the compiler will write.
 */
export interface StudySnapshotCodec extends Schema.Struct<typeof StudySnapshotStruct.fields> {}
export const StudySnapshotSchema: StudySnapshotCodec = StudySnapshotStruct
export type StudySnapshot = typeof StudySnapshotSchema.Type

/** Whether the study has changes its file does not hold: close and quit ask to save them. */
export const hasUnsavedChanges = (
  snapshot: Pick<StudySnapshot, "revision" | "savedRevision">,
): boolean => snapshot.revision !== snapshot.savedRevision

/** Whether the study is as a new one: no file, no part, unchanged and idle. Nothing to lose. */
export const holdsNothing = (
  snapshot: Pick<StudySnapshot, "file" | "geometry" | "run" | "revision" | "savedRevision">,
): boolean =>
  snapshot.file === null &&
  snapshot.geometry.status === "none" &&
  snapshot.run.state === "idle" &&
  !hasUnsavedChanges(snapshot)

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
