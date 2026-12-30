import { useCallback, useEffect, useState, type DragEvent, type ReactNode } from "react"
import { openFile } from "@/lib/open-part"
import { CompactCanvas } from "@/lib/compact"
import {
  ACTIVITY_ABOVE_VIEW_BAR,
  isCompact,
  overlayLayout,
  type OverlayLayout,
  RIGHT_PANEL_WIDTH,
  rightPanel,
  STACKED_MIN,
  TREE_WIDTH,
} from "@/lib/panels"
import { personActed, useSession } from "@/state/session-store"
import { editorOf } from "@/state/editor"
import { useUi } from "@/state/ui-store"
import { ActivityPill } from "../activity/ActivityDock"
import { PanelBoundary } from "../common/PanelBoundary"
import { Lobby } from "../lobby/Lobby"
import { Inspector } from "../inspector/Inspector"
import { CommandPalette } from "../palette/CommandPalette"
import { StudyTree } from "../tree/StudyTree"
import { CompareView } from "../viewport/CompareView"
import { Viewport } from "../viewport/Viewport"
import { CommandBar } from "./CommandBar"
import { OpenPartDialog } from "./OpenPartDialog"
import { ListDialog } from "../results/ListDialog"
import { CopyStudyDialog } from "./CopyStudyDialog"
import { ShortcutSheet } from "./ShortcutSheet"
import { SettingsDialog } from "./SettingsDialog"
import { TitleBar } from "./TitleBar"
import { useShortcuts } from "./useShortcuts"

/**
 * Slim title bar over a full-bleed canvas. Everything else floats over the model (Pascal's docks):
 * the command bar at the top, the study tree and legend on the left, the properties panel or the
 * verdict on the right, view controls and activity along the bottom.
 */
export function Workspace() {
  useShortcuts()
  // A person's input ends an agent's playback at once: they act on the real study.
  useEffect(() => {
    const opts = { capture: true, passive: true } as const
    window.addEventListener("pointerdown", personActed, opts)
    window.addEventListener("keydown", personActed, opts)
    return () => {
      window.removeEventListener("pointerdown", personActed, opts)
      window.removeEventListener("keydown", personActed, opts)
    }
  }, [])
  const snap = useSession((s) => s.snapshot)
  const editorKind = useUi((s) => editorOf(s.mode)?.kind ?? "none")
  const hasGeometry = snap?.geometry.status === "loaded"
  // The compare view stands in for the 3D view while both runs exist; the panels stay usable.
  const comparing = useUi((s) => s.compare !== null) && !!snap?.results && !!snap.previousResults
  const dismissedProposal = useUi((s) => s.dismissedProposal)
  const notesOpen = useUi((s) => s.notesOpen)
  const right = rightPanel(snap, editorKind !== "none", dismissedProposal, notesOpen)
  const [measure, { layout, compact }] = useCanvasLayout()
  const [dragging, setDragging] = useState(false)
  const dock =
    right !== null ? (
      <PanelBoundary key={editorKind} name="inspector">
        <Inspector panel={right} />
      </PanelBoundary>
    ) : null
  // Stacked, the dock joins the tree's column (lib/panels `overlayLayout`). After the legend, the
  // two give way together, each down to a few rows (or all of itself, if shorter), and scroll.
  const sidebar = !hasGeometry ? null : layout === "beside" ? (
    <StudyTree />
  ) : (
    <>
      <div
        className="flex min-h-0 shrink flex-col"
        style={{ minHeight: atLeast(STACKED_MIN.tree) }}
      >
        <StudyTree />
      </div>
      {dock !== null ? (
        <div
          className="flex max-h-[60%] min-h-0 w-full shrink flex-col"
          style={{ minHeight: atLeast(STACKED_MIN.dock) }}
        >
          {dock}
        </div>
      ) : null}
    </>
  )

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) openFile(file)
  }

  return (
    <CompactCanvas value={compact}>
      <div
        className="flex h-dvh flex-col overflow-hidden bg-background text-foreground"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return
          e.preventDefault()
          if (!dragging) setDragging(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target || !e.relatedTarget) setDragging(false)
        }}
        onDrop={onDrop}
      >
        <TitleBar />
        <main ref={measure} aria-label="Study" className="relative min-h-0 flex-1 overflow-hidden">
          <PanelBoundary name="3D view">
            {comparing ? (
              <CompareView layout={layout} sidebar={sidebar} />
            ) : (
              <Viewport layout={layout} sidebar={sidebar} right={right} />
            )}
          </PanelBoundary>
          {hasGeometry ? (
            layout === "beside" ? (
              <Overlays right={dock} />
            ) : (
              <StackedOverlays />
            )
          ) : (
            <Lobby dragging={dragging} />
          )}
        </main>
        <CommandPalette />
        <OpenPartDialog />
        <ListDialog />
        <CopyStudyDialog />
        <ShortcutSheet />
        <SettingsDialog />
      </div>
    </CompactCanvas>
  )
}

/**
 * The one layout owner of the floating layers over the canvas: a grid of three columns. The left
 * one is the study tree's width (the tree itself heads the viewport's left column, above the
 * legend), the command bar centres in the free middle, and the right column stacks the dock over
 * the activity pill or feed, so neither can cover the other and the bar never runs under a dock.
 */
function Overlays({ right }: { right: ReactNode }) {
  return (
    // Where the middle column is narrower than the command bar (~510px: below a 72rem overlay),
    // the bar spans the middle and right columns and the right dock starts on the row below it,
    // so the two never overlap.
    <div
      className="@container/ov pointer-events-none absolute inset-3 z-20 grid grid-rows-[auto_minmax(0,1fr)] gap-3"
      style={{ gridTemplateColumns: `${TREE_WIDTH}px minmax(0, 1fr) auto` }}
    >
      <div aria-hidden className="row-[1/3]" />
      <div className="@container col-[2/3] row-[1/2] flex min-w-0 justify-center self-start *:pointer-events-auto @max-[72rem]/ov:col-[2/4]">
        <CommandBar />
      </div>
      {/* Below 72rem the centred view bar reaches under this column: it then ends above the
          bar's row (40px bar + 8px gap), so the activity feed never covers the view buttons. */}
      <div className="col-[3/4] row-[1/3] flex min-h-0 w-[336px] flex-col items-stretch gap-3 *:pointer-events-auto @max-[72rem]/ov:row-[2/3] @max-[72rem]/ov:mb-12">
        {right}
        <ActivityPill />
      </div>
    </div>
  )
}

/**
 * The floating layers on a canvas too narrow for the right column: the command bar across the
 * top, and the activity alone in the bottom-right corner, above the view bar's row. The right
 * dock is in the left column, under the tree (Viewport's `sidebar`).
 */
function StackedOverlays() {
  return (
    <div className="pointer-events-none absolute inset-3 z-20 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-3">
      <div className="@container flex min-w-0 justify-center self-start *:pointer-events-auto">
        <CommandBar />
      </div>
      <div
        style={{ marginBottom: ACTIVITY_ABOVE_VIEW_BAR, width: RIGHT_PANEL_WIDTH }}
        className="flex min-h-0 max-w-full flex-col items-stretch justify-self-end *:pointer-events-auto"
      >
        <ActivityPill />
      </div>
    </div>
  )
}

/**
 * A flex item's floor: `px`, or its whole content when that is shorter. Where `calc-size()` is not
 * supported the style is dropped and the item's `min-h-0` stands.
 */
const atLeast = (px: number) => `calc-size(max-content, min(size, ${px}px))`

/**
 * The canvas's layout from its width, measured where it is drawn: a gallery frame or a test can be
 * narrower than the window. Measured on attach as well as on resize, so the first paint is right.
 */
function useCanvasLayout() {
  const [layout, setLayout] = useState<OverlayLayout>("beside")
  const [compact, setCompact] = useState(false)
  const measure = useCallback((el: HTMLElement | null) => {
    if (el === null) return
    const read = (width: number) => {
      setLayout(overlayLayout(width))
      setCompact(isCompact(width))
    }
    read(el.getBoundingClientRect().width)
    const watch = new ResizeObserver(([entry]) => {
      if (entry) read(entry.contentRect.width)
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return [measure, { layout, compact }] as const
}
