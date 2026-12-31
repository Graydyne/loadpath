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
 * The command bar's narrowest drawing, px: menu verbs without their chevrons, and Run study with
 * only a readiness icon (no word). Below its full width (548px) in its `@container` it draws so;
 * the classes are literal here so Tailwind finds them, and the browser test
 * `test/ui/narrow-window.test.tsx` holds the bar inside its canvas at the widths that use them.
 */
const COMMAND_BAR_MIN_WIDTH = 392
export const COMPACT_BAR = {
  hidden: "@max-[34.25rem]:hidden",
  progress: "@max-[34.25rem]:pl-1",
  runSlot: "@max-[34.25rem]:w-[152px]",
} as const

/** Top of whatever sits under the command bar's row, px. */
const BELOW_COMMAND_BAR = DOCK_INSET + COMMAND_BAR_HEIGHT + DOCK_INSET

/**
 * How the docks share a canvas. "beside": the tree heads a left column and the right dock has its
 * own column. "stacked": the canvas is too narrow for both columns, so the right dock joins the
 * left column under the tree, and that column starts below the command bar.
 */
export type OverlayLayout = "beside" | "stacked"

/**
 * The narrowest canvas with room beside the tree for the right dock and, over it, the command bar
 * (Workspace `Overlays`), px.
 */
export const BESIDE_MIN_WIDTH =
  DOCK_INSET +
  TREE_WIDTH +
  DOCK_INSET +
  Math.max(RIGHT_PANEL_WIDTH, COMMAND_BAR_MIN_WIDTH) +
  DOCK_INSET

/**
 * Stacked, the least height the tree (its header and two rows) and the dock keep before they
 * scroll, px.
 */
export const STACKED_MIN = { tree: 112, dock: 120 } as const

/** The one place a canvas width picks its layout. */
export const overlayLayout = (canvasWidth: number): OverlayLayout =>
  canvasWidth < BESIDE_MIN_WIDTH ? "stacked" : "beside"

/**
 * Whether a canvas is compact: a window on half a laptop screen, where the docks cover much of the
 * part. There the study tree starts folded and the part is framed in the room the panels leave
 * (lib/view-room).
 */
export const isCompact = (canvasWidth: number): boolean => canvasWidth < 960

/**
 * The cube's centre from the canvas's top-right corner, px: below the command bar's row and left
 * of the right dock at every width, so neither covers or clips it.
 */
export const VIEW_CUBE_MARGIN: [number, number] = [
  DOCK_INSET + RIGHT_PANEL_WIDTH + DOCK_INSET + VIEW_CUBE_HALF,
  BELOW_COMMAND_BAR + VIEW_CUBE_HALF,
]

/** Where the cube sits: left of the right dock beside, in the top-right corner when stacked. */
export const viewCubeMargin = (layout: OverlayLayout): [number, number] =>
  layout === "beside"
    ? VIEW_CUBE_MARGIN
    : [DOCK_INSET + VIEW_CUBE_HALF, BELOW_COMMAND_BAR + VIEW_CUBE_HALF]

/** Height of the activity pill, px, and how far its column ends above the view bar's row. */
const ACTIVITY_PILL_HEIGHT = 36
export const ACTIVITY_ABOVE_VIEW_BAR = 48

/** The view toolbar's row at the canvas's foot (ViewToolbar: `bottom-3`, `h-10`), px. */
const VIEW_BAR_TOP = DOCK_INSET + 40
/**
 * The axis triad's box, px. Its axes reach about 24px from the centre, so the box keeps 8px of
 * blank margin of its own on every side.
 */
export const TRIAD_SIZE = 64
const TRIAD_INSET = 8

/**
 * The triad's distance from the canvas's foot, px. Beside, the view bar is centred clear of it, so
 * it sits in the corner. Stacked, the bar spans the canvas, so the triad's box stands on the bar's
 * row (its own margin is the gap), and the left column gives up the least height.
 */
export const triadBottom = (layout: OverlayLayout): number =>
  layout === "beside" ? TRIAD_INSET : VIEW_BAR_TOP

/**
 * The left overlay column's edges in the canvas, px. Beside, it runs from the top to above the
 * triad. Stacked, it starts under the command bar, keeps clear of the view cube on its right and
 * ends above the triad and the activity pill.
 */
export function leftColumnBox(layout: OverlayLayout): {
  readonly top: number
  readonly bottom: number
  readonly right?: number
} {
  if (layout === "beside")
    return { top: DOCK_INSET, bottom: triadBottom(layout) + TRIAD_SIZE + DOCK_INSET }
  return {
    top: BELOW_COMMAND_BAR,
    right: DOCK_INSET + 2 * VIEW_CUBE_HALF + DOCK_INSET,
    bottom: Math.max(
      triadBottom(layout) + TRIAD_SIZE + 4,
      DOCK_INSET + ACTIVITY_ABOVE_VIEW_BAR + ACTIVITY_PILL_HEIGHT + DOCK_INSET,
    ),
  }
}

/**
 * The boxes the floating overlays cover on a canvas of `size`, px: the view cube, the right
 * column while a panel is open beside the tree, and `panels`, the left column's panels (tree,
 * legend, and the right dock when stacked) as measured on screen. Callout labels and the agent's
 * words make way for all of them (lib/label-layout).
 */
export function overlayRects(
  size: { readonly width: number; readonly height: number },
  right: RightPanel,
  panels: readonly Rect[] = [],
): Rect[] {
  const layout = overlayLayout(size.width)
  const [fromRight, fromTop] = viewCubeMargin(layout)
  const cubeX = size.width - fromRight
  const cube: Rect = {
    l: cubeX - VIEW_CUBE_HALF,
    t: fromTop - VIEW_CUBE_HALF,
    r: cubeX + VIEW_CUBE_HALF,
    b: fromTop + VIEW_CUBE_HALF,
  }
  if (right === null || layout === "stacked") return [cube, ...panels]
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
