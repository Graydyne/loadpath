import type { ReactNode } from "react"
import { DOCK_INSET, leftColumnBox, type OverlayLayout } from "@/lib/panels"

/**
 * The left overlay column of a 3D view: the tree, the legend, the selection line, and the right
 * dock too when the canvas is too narrow for it beside the tree (lib/panels `overlayLayout`).
 * Panels stack in its flow, so the legend never covers what is above or below it.
 * data-overlay-panels: the callout layout keeps labels off each of its panels.
 */
export function OverlayColumn({
  layout,
  children,
}: {
  layout: OverlayLayout
  children: ReactNode
}) {
  return (
    <div
      data-overlay-panels
      style={{ left: DOCK_INSET, ...leftColumnBox(layout) }}
      className="pointer-events-none absolute z-10 flex flex-col items-start gap-2 *:pointer-events-auto"
    >
      {children}
    </div>
  )
}
