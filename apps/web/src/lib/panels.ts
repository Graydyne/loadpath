import type { StudySnapshot } from "../protocol"
import type { Rect } from "./label-layout"
import { shownProposal } from "./proposal"

/*
 * Which floating panels the workspace shows (DESIGN.md "show less, reveal on demand"). One place
 * decides, so the viewport can keep its view cube clear of the right column.
 */

export type RightPanel =
  "editor" | "proposal" | "notes" | "verdict" | "guide" | "resultsNote" | null

/** Width of the study tree, the head of the left overlay column, px. Rows truncate to it. */
export const TREE_WIDTH = 264

/** Width of the right column (PropertiesPanel, verdict, setup guide), px. */
export const RIGHT_PANEL_WIDTH = 336
/** Inset of every floating dock from the canvas edge, px. */
export const DOCK_INSET = 12
/** Height of the floating command bar, px: the overlay's first row. */
export const COMMAND_BAR_HEIGHT = 44
/** Half the view cube's drawn box (drei's cube, labels and edge handles included), px. */
export const VIEW_CUBE_HALF = 48
/**
 * The cube's centre from the canvas's top-right corner, px: below the command bar's row and left
 * of the right dock at every width, so neither covers or clips it.
 */
export const VIEW_CUBE_MARGIN: [number, number] = [
  DOCK_INSET + RIGHT_PANEL_WIDTH + DOCK_INSET + VIEW_CUBE_HALF,
  DOCK_INSET + COMMAND_BAR_HEIGHT + DOCK_INSET + VIEW_CUBE_HALF,
]

/**
 * The boxes the floating overlays cover on a canvas of `size`, px: the view cube, the right
 * column while a panel is open, and `panels`, the left column's panels (tree, legend) as measured
 * on screen. Callout labels and the agent's words make way for all of them (lib/label-layout).
 */
export function overlayRects(
  size: { readonly width: number; readonly height: number },
  right: RightPanel,
  panels: readonly Rect[] = [],
): Rect[] {
  const [fromRight, fromTop] = VIEW_CUBE_MARGIN
  const cubeX = size.width - fromRight
  const cube: Rect = {
    l: cubeX - VIEW_CUBE_HALF,
    t: fromTop - VIEW_CUBE_HALF,
    r: cubeX + VIEW_CUBE_HALF,
    b: fromTop + VIEW_CUBE_HALF,
  }
  if (right === null) return [cube, ...panels]
  const column: Rect = {
    l: size.width - DOCK_INSET - RIGHT_PANEL_WIDTH - DOCK_INSET,
    t: 0,
    r: size.width,
    b: size.height,
  }
  return [cube, column, ...panels]
}

/**
 * The editor while one is open; else an agent's proposal while it waits (or until a rejected or
 * dropped one is closed); else the review notes while they are open; else the verdict once there are results; else the setup guide while
 * something still blocks the run; else why the study's saved results were not opened, when they
 * were not. A ready study shows nothing else: Run is the next step.
 */
export function rightPanel(
  snap: StudySnapshot | null,
  editorOpen: boolean,
  dismissedProposal: string | null = null,
  notesOpen = false,
): RightPanel {
  if (snap?.geometry.status !== "loaded") return null
  if (editorOpen) return "editor"
  if (shownProposal(snap, dismissedProposal) !== null) return "proposal"
  if (notesOpen) return "notes"
  if (snap.results) return "verdict"
  if (snap.problems.some((p) => p.severity === "error")) return "guide"
  // Saved results that could not be opened: say why, rather than show nothing.
  return snap.resultsNote === undefined ? null : "resultsNote"
}
