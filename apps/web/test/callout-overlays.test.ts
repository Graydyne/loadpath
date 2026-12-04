import { describe, expect, it } from "vitest"
import { overlayRects, VIEW_CUBE_MARGIN } from "../src/lib/panels"
import { labelRect, placeLabels } from "../src/lib/label-layout"

/*
 * The dry run's "Sharp corner" callout sat under the view cube and the verdict card. The floating
 * overlays are boxes the callouts make way for, like the agent's words.
 */

const view = { width: 1440, height: 900 }
const overlaps = (a: ReturnType<typeof labelRect>, b: ReturnType<typeof labelRect>) =>
  a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

describe("callouts and the floating overlays", () => {
  it("keep a label off the view cube", () => {
    const [right, down] = VIEW_CUBE_MARGIN
    const label = { x: view.width - right - 60, y: down + 50, w: 140, h: 24, visible: true }
    const rects = overlayRects(view, null)
    const [side = { x: "e" as const, y: "n" as const }] = placeLabels([label], view, rects)
    expect(rects.some((r) => overlaps(r, labelRect(label, side)))).toBe(false)
  })

  it("keep a label off the verdict card in the right column", () => {
    const label = { x: view.width - 420, y: 400, w: 160, h: 24, visible: true }
    const rects = overlayRects(view, "verdict")
    const [side = { x: "e" as const, y: "n" as const }] = placeLabels([label], view, rects)
    expect(side.x).toBe("w")
    expect(rects.some((r) => overlaps(r, labelRect(label, side)))).toBe(false)
  })
})

// Final takes: "showing you the weakest spot, the underside of the base, next to the left hole"
// opened leftward and slid under the von Mises legend, hiding its start. The left column's
// panels (tree, legend) are blocked space like the right column, and the words wrap at 280px.
describe("the agent's words and the left column", () => {
  const LABEL = "showing you the weakest spot, the underside of the base, next to the left hole"
  // The legend as it sits in the left column (left-3, under the tree).
  const legend = { l: 12, t: 300, r: 220, b: 560 }

  it("count the left column's panels as blocked, with the fixed overlays", () => {
    const rects = overlayRects(view, null, [legend])
    expect(rects).toContainEqual(legend)
  })

  it("open where the legend does not cover them, near the left overlay", () => {
    const rects = overlayRects(view, null, [legend])
    // Wrapped at 280px: the name tag, then two lines of words.
    const words = { x: 300, y: 420, w: 280, h: 60, visible: true, agent: true }
    for (const x of [230, 260, 300, 420]) {
      const at = { ...words, x }
      const [side = { x: "e" as const, y: "s" as const }] = placeLabels([at], view, rects)
      const r = labelRect(at, side)
      expect(
        rects.some((o) => overlaps(o, r)),
        `${LABEL} at x=${x}`,
      ).toBe(false)
    }
  })

  it("wrap to at most 280px instead of one long line", async () => {
    const { createElement } = await import("react")
    const { renderToStaticMarkup } = await import("react-dom/server")
    const { AgentCursorMark } = await import("../src/components/viewport/AgentCursor")
    const html = renderToStaticMarkup(
      createElement(AgentCursorMark, {
        focus: { author: { kind: "agent", name: "Claude" }, faces: [], cmd: "view.focus", seq: 1 },
        doing: LABEL,
        visible: true,
      }),
    )
    const span = new RegExp(`<span class="([^"]*)">${LABEL}</span>`).exec(html)?.[1] ?? ""
    expect(span).toContain("max-w-[280px]")
    expect(span).not.toContain("whitespace-nowrap")
  })
})
