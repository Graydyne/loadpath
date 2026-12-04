import {
  LOAD_KINDS,
  QUALITY_CHECK_IDS,
  RUN_STAGES,
  SUPPORT_KINDS,
  VERDICT_OUTCOMES,
} from "@loadpath/contracts"
import { RESULT_FIELD_PRESENTATION } from "@loadpath/viewport"
import { EXPORT_PHASES } from "../lib/report-export"
import type { RowStatus } from "../lib/tree-status"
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
  CameraRig: "camera control inside Viewport, no visuals",
  Edges: "scene object inside Viewport",
  FrameDemand: "render-loop helper, no visuals",
  Glyphs: "scene object inside Viewport",
  PartMesh: "scene object inside Viewport",
  Triad: "drawn inside Viewport",
  // Thin wrappers whose content has its own entries.
  ReportRoute: "route wrapper around ReportPage",
  Inspector: "panel switch around the *PM entries",
  PropertiesPanel: "frame of the *PM entries",
  // Hooks and helpers, not components.
  useQueryPreview: "hook, seen in the SelectionBox query entries",
  useShortcuts: "hook",
  useTreeKeyboard: "hook",
  "tree-keys": "helper",
  "command-context": "helper: binds the command registry to the stores",
  "scene-data": "helper",
  "theme-colors": "helper",
  UnsavedChanges: "renders nothing: the browser's leave-page dialog and a sonner restore toast",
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
  { union: "VerdictOutcome", component: "VerdictCard", members: VERDICT_OUTCOMES },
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
  { union: "Plot", component: "Legend", members: Object.keys(RESULT_FIELD_PRESENTATION) },
  {
    union: "RowStatus",
    component: "TreeRow",
    members: all<RowStatus>({ idle: true, busy: true, "done-unseen": true }),
  },
  { union: "SupportKind", component: "FixturePanel", members: SUPPORT_KINDS },
  { union: "LoadKind", component: "LoadPanel", members: LOAD_KINDS },
  {
    union: "ExportState",
    component: "ExportReportMenu",
    members: Object.keys(EXPORT_PHASES),
  },
]
