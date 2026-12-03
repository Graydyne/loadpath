import type { StudySnapshot } from "../protocol"

/*
 * Which floating panels the workspace shows (DESIGN.md "show less, reveal on demand"). One place
 * decides, so the viewport can keep its view cube clear of the right column.
 */

export type RightPanel = "editor" | "verdict" | "guide" | null

/** Width of the right column (PropertiesPanel, verdict, setup guide), px. */
export const RIGHT_PANEL_WIDTH = 336
/** Inset of every floating dock from the canvas edge, px. */
export const DOCK_INSET = 12

/**
 * The editor while one is open; else the verdict once there are results; else the setup guide
 * while something still blocks the run. A ready study shows nothing: Run is the next step.
 */
export function rightPanel(snap: StudySnapshot | null, editorOpen: boolean): RightPanel {
  if (snap?.geometry.status !== "loaded") return null
  if (editorOpen) return "editor"
  if (snap.results) return "verdict"
  return snap.problems.some((p) => p.severity === "error") ? "guide" : null
}
