import type { Rect } from "../../lib/label-layout"

/** The panels floating over a view: its left column's, and every dock and bar over its canvas. */
const LEFT_COLUMN = "[data-overlay-panels] > *"
const EVERY_PANEL = `${LEFT_COLUMN}, [data-side="right"], [data-canvas-bar]`

/** The matching panels round the canvas as laid out now, in canvas px. */
function rectsOf(canvas: HTMLElement, selector: string): Rect[] {
  let scope = canvas.parentElement
  while (scope !== null && scope.querySelector("[data-overlay-panels]") === null)
    scope = scope.parentElement
  if (scope === null) return []
  const origin = canvas.getBoundingClientRect()
  const root = selector === EVERY_PANEL ? (scope.closest("main") ?? scope) : scope
  return [...root.querySelectorAll<HTMLElement>(selector)].flatMap((el) => {
    const b = el.getBoundingClientRect()
    return b.width === 0 || b.height === 0
      ? []
      : [
          {
            l: b.left - origin.left,
            t: b.top - origin.top,
            r: b.right - origin.left,
            b: b.bottom - origin.top,
          },
        ]
  })
}

/** The left column's panels: callout labels keep off them. */
export const panelRects = (canvas: HTMLElement): Rect[] => rectsOf(canvas, LEFT_COLUMN)

/** Everything over the canvas: the part is framed clear of it in a compact window. */
export const coveredRects = (canvas: HTMLElement): Rect[] => rectsOf(canvas, EVERY_PANEL)
