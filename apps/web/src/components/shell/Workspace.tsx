import { useState, type DragEvent } from "react"
import { openFile } from "@/lib/open-part"
import { rightPanel } from "@/lib/panels"
import { useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { ActivityPill } from "../activity/ActivityDock"
import { PanelBoundary } from "../common/PanelBoundary"
import { EmptyState } from "../empty/EmptyState"
import { Inspector } from "../inspector/Inspector"
import { CommandPalette } from "../palette/CommandPalette"
import { StudyTree } from "../tree/StudyTree"
import { Viewport } from "../viewport/Viewport"
import { CommandBar } from "./CommandBar"
import { OpenPartDialog } from "./OpenPartDialog"
import { TitleBar } from "./TitleBar"
import { useShortcuts } from "./useShortcuts"

/**
 * Slim title bar over a full-bleed canvas. Everything else floats over the model (Pascal's docks):
 * the command bar at the top, the study tree and legend on the left, the properties panel or the
 * verdict on the right, view controls and activity along the bottom.
 */
export function Workspace() {
  useShortcuts()
  const snap = useSession((s) => s.snapshot)
  const editorKind = useUi((s) => s.editor?.kind ?? "none")
  const hasGeometry = snap?.geometry.status === "loaded"
  const right = rightPanel(snap, editorKind !== "none")
  const [dragging, setDragging] = useState(false)

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) openFile(file)
  }

  return (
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
      <main aria-label="Study" className="relative min-h-0 flex-1 overflow-hidden">
        <PanelBoundary name="3D view">
          <Viewport sidebar={hasGeometry ? <StudyTree /> : null} right={right} />
        </PanelBoundary>
        {hasGeometry ? (
          <>
            <CommandBar compact={right !== null} />
            {right !== null ? (
              <PanelBoundary key={editorKind} name="inspector">
                <Inspector panel={right} />
              </PanelBoundary>
            ) : null}
            <ActivityPill />
          </>
        ) : (
          <EmptyState dragging={dragging} />
        )}
      </main>
      <CommandPalette />
      <OpenPartDialog />
    </div>
  )
}
