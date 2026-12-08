import { useState } from "react"
import { HINT_MAX_WIDTH, hintCovered, hintFor, hintText } from "@/lib/mode-hints"
import type { RightPanel } from "@/lib/panels"
import { useUi } from "@/state/ui-store"

/**
 * One quiet line at the foot of the canvas: the keys for the mode or the gesture in progress
 * (lib/mode-hints), or nothing. It says nothing while the right dock reaches under it.
 */
export function HintLine({ right, hasResult }: { right: RightPanel; hasResult: boolean }) {
  const mode = useUi((s) => s.mode)
  const gesture = useUi((s) => s.gesture)
  const [width, setWidth] = useState<number | null>(null)
  // The canvas's width, from the line's positioned parent (an external system: the layout).
  const measure = (el: HTMLElement | null) => {
    const canvas = el?.parentElement
    if (!canvas) return
    const watch = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? null))
    watch.observe(canvas)
    return () => watch.disconnect()
  }
  const hint = hintFor({ mode, gesture, hasResult })
  const covered = width === null || hintCovered({ width, height: 0 }, right)
  return (
    <p
      ref={measure}
      role="status"
      aria-live="polite"
      style={{ maxWidth: HINT_MAX_WIDTH }}
      className={`float pointer-events-none absolute bottom-16 left-1/2 z-10 -translate-x-1/2 rounded-md px-2 py-1 text-sm text-pretty ${hint === null || covered ? "invisible" : ""}`}
    >
      {hint === null ? null : hintText(hint)}
    </p>
  )
}
