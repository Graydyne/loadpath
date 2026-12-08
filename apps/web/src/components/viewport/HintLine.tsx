import { useState } from "react"
import { HINT_MAX_WIDTH, hintCovered, hintFor, hintText } from "@/lib/mode-hints"
import { type RightPanel, TREE_WIDTH } from "@/lib/panels"
import { useUi } from "@/state/ui-store"

/**
 * One quiet line with the keys for the mode or the gesture in progress (lib/mode-hints), or
 * nothing. It is centred at the canvas's foot ("canvas"); where the right dock reaches under that
 * spot, or the panels are stacked, the copy at the foot of the left column ("column") says it
 * instead, so the line is never lost. Viewport renders both; each shows only in its own case.
 */
export function HintLine({
  right,
  hasResult,
  placement = "canvas",
}: {
  right: RightPanel
  hasResult: boolean
  placement?: "canvas" | "column"
}) {
  const mode = useUi((s) => s.mode)
  const gesture = useUi((s) => s.gesture)
  const [width, setWidth] = useState<number | null>(null)
  // The canvas's width, from the positioned ancestor (an external system: the layout).
  const measure = (el: HTMLElement | null) => {
    const canvas = placement === "canvas" ? el?.parentElement : el?.parentElement?.parentElement
    if (!canvas) return
    const watch = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? null))
    watch.observe(canvas)
    return () => watch.disconnect()
  }
  const hint = hintFor({ mode, gesture, hasResult })
  const covered = width === null ? null : hintCovered({ width, height: 0 }, right)
  if (placement === "column")
    return (
      <p
        ref={measure}
        role="status"
        aria-live="polite"
        style={{ maxWidth: TREE_WIDTH }}
        className={`float shrink-0 rounded-md px-2 py-1 text-sm text-pretty ${hint === null || covered !== true ? "hidden" : ""}`}
      >
        {hint === null ? null : hintText(hint)}
      </p>
    )
  return (
    <p
      ref={measure}
      role="status"
      aria-live="polite"
      style={{ maxWidth: HINT_MAX_WIDTH }}
      className={`float pointer-events-none absolute bottom-16 left-1/2 z-10 -translate-x-1/2 rounded-md px-2 py-1 text-sm text-pretty ${hint === null || covered !== false ? "invisible" : ""}`}
    >
      {hint === null ? null : hintText(hint)}
    </p>
  )
}
