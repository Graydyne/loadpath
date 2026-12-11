import {
  type AnchorStatus,
  type MarkupStatus,
  type UpdateState,
  AVAILABLE_LOAD_KINDS,
  PROPOSAL_STATES,
  QUALITY_CHECK_IDS,
  RUN_STAGES,
  AVAILABLE_SUPPORT_KINDS,
  TAB_STATES,
  VERDICT_OUTCOMES,
} from "@loadpath/contracts"
import { RESULT_FIELD_PRESENTATION } from "@loadpath/viewport"
import { EXPORT_PHASES } from "../lib/report-export"
import type { RowStatus } from "../lib/tree-status"
import type { SectionVolume } from "../components/viewport/SectionPanel"
import type { CheckStatus, QualityBadge } from "../lib/verdict"

/**
 * What the gallery must show, checked by test/gallery-coverage.test.ts. Pure data, no React, so the
 * test runs in Node.
 *
 * A component file under src/components (outside ui/) needs a gallery entry whose `component`
 * is its file name, or a line in EXEMPT that says where it is seen instead. Every member of a
 * union below needs an entry of that component whose `state` names it: the state equals the member
 * or starts with it followed by a space, comma or colon ("fails", "fails: safety factor").
 */
export const EXEMPT: Readonly<Record<string, string>> = {
  // Three.js scene objects: they draw into the canvas, seen in the Viewport entries.
  AgentCursor: "scene object inside Viewport",
  // The results panel's disclosure: seen in the VerdictCard and Candidates entries.
  Fold: "disclosure inside VerdictCard (What changed, Reaction forces)",
  CameraRig: "camera control inside Viewport, no visuals",
  LookTracker: "reads the camera's direction inside Viewport, no visuals",
  GroundGrid: "scene object inside Viewport",
  ViewNavigation: "mouse and key navigation inside Viewport, no visuals",
  "grid-view": "camera-to-grid helper for GroundGrid, no visuals",
  "view-cube-look": "the ViewCube's colours, seen in the view-cube entry",
  Edges: "scene object inside Viewport",
  BodyOutline: "scene object inside Viewport, drawn while a body's tree row is hovered",
  UndeformedOutline: "scene object inside Viewport, seen in viewport-undeformed-outline",
  FreeMotionGhost: "scene object inside Viewport, seen in the viewport-free-* entries",
  FrameDemand: "render-loop helper, no visuals",
  OverlayColumn: "the left column of panels, seen in every Workspace and Viewport entry",
  Glyphs: "scene object inside Viewport",
  ThermalGlyphs: "scene object inside Viewport (heat boundaries), seen in viewport-thermal-loads",
  MeshFailure: "inside RunControl's run error, seen in the RunControl mesh-failed entry",
  RefineGlyphs: "scene object inside Viewport (mesh controls; viewport-refine, viewport-draft-*)",
  PartMesh: "scene object inside Viewport",
  SectionCap: "scene object inside Viewport (the section's cut face)",
  Triad: "drawn inside Viewport",
  FacePicker: "scene helper inside Viewport: Select Other's raycast and its see-through face",
  "face-picks": "helper: raycast hits to faces, nearest first",
  "bvh-raycast": "helper: the part's raycast through a bounds tree, no visuals",
  // Thin wrappers whose content has its own entries.
  ReportRoute: "route wrapper around ReportPage",
  Lobby: "container around LobbyView (lists the projects), seen in the lobby-* entries",
  ProjectPicture: "a card's picture, seen in the ProjectCard and LobbyView entries",
  Inspector: "panel switch around the *PM entries",
  PropertiesPanel: "frame of the *PM entries",
  ConnectorForces: "the connector table inside VerdictCard's details, shown after a run with bolts",
  BoltedJoints:
    "the preloaded joints table inside VerdictCard's details, shown after a run with a preloaded bolt",
  // Hooks and helpers, not components.
  useQueryPreview: "hook, seen in the SelectionBox query entries",
  useShortcuts: "hook",
  useExiting: "hook: holds the activity pill's sentence while it fades",
  useTreeKeyboard: "hook",
  "tree-keys": "helper",
  "command-context": "helper: binds the command registry to the stores",
  "scene-data": "helper",
  "theme-colors": "helper",
  UnsavedChanges: "container: the browser's leave-page dialog, and RestoreDialog (its own entry)",
  "unsaved-model": "helper: when to block unload, and the restore question",
  frame: "helper",
  "command-menu": "helper: a command as a menu entry, seen in the CommandBar and TitleBar entries",
}

const all = <T extends string>(members: Record<T, true>): readonly T[] =>
  Object.keys(members) as T[]

export interface UnionCoverage {
  readonly union: string
  readonly component: string
  readonly members: readonly string[]
}

export const UNIONS: readonly UnionCoverage[] = [
  // The update states the title bar shows; off, idle and checking show nothing.
  {
    union: "UpdateState",
    component: "UpdatePill",
    members: all<Exclude<UpdateState, "off" | "idle" | "checking">>({
      available: true,
      downloading: true,
      ready: true,
      restarting: true,
      failed: true,
    }),
  },
  {
    union: "AnchorStatus",
    component: "NotesPanel",
    members: all<AnchorStatus>({
      anchored: true,
      moved: true,
      waiting: true,
      gone: true,
      stale: true,
    }),
  },
  {
    union: "MarkupStatus",
    component: "NotesPanel",
    members: all<MarkupStatus>({ open: true, resolved: true, rejected: true }),
  },
  { union: "VerdictOutcome", component: "VerdictCard", members: VERDICT_OUTCOMES },
  { union: "TabState", component: "StudyTabs", members: TAB_STATES },
  {
    union: "QualityBadge",
    component: "VerdictCard",
    members: all<QualityBadge>({ green: true, amber: true, red: true }),
  },
  {
    union: "CheckStatus",
    component: "VerdictCard",
    members: all<CheckStatus>({ pass: true, warn: true, fail: true }),
  },
  { union: "QualityCheckId", component: "ReportPage", members: QUALITY_CHECK_IDS },
  {
    union: "StaleReason",
    component: "VerdictCard",
    members: ["stale-changed", "stale-failed", "stale-cancelled"],
  },
  { union: "RunStage", component: "RunControl", members: RUN_STAGES },
  // An accepted proposal shows no panel: its changes are in the tree and the history.
  {
    union: "ProposalState",
    component: "ProposalPanel",
    members: PROPOSAL_STATES.filter((s) => s !== "accepted"),
  },
  { union: "Plot", component: "Legend", members: Object.keys(RESULT_FIELD_PRESENTATION) },
  {
    union: "RowStatus",
    component: "TreeRow",
    members: all<RowStatus>({ idle: true, busy: true, "done-unseen": true }),
  },
  { union: "SupportKind", component: "FixturePanel", members: AVAILABLE_SUPPORT_KINDS },
  { union: "LoadKind", component: "LoadPanel", members: AVAILABLE_LOAD_KINDS },
  {
    union: "SectionVolume",
    component: "SectionPanel",
    members: all<SectionVolume>({ ready: true, loading: true, none: true, failed: true }),
  },
  {
    union: "ExportState",
    component: "ExportReportMenu",
    members: Object.keys(EXPORT_PHASES),
  },
]
