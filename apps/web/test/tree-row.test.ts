import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { TreeRow, type TreeRowSpec } from "../src/components/tree/TreeRow"
import { SafetyIcon } from "../src/components/icons"

const LONG = "Factor of Safety1 (-Max von Mises Stress-)"

const render = (row: Partial<TreeRowSpec>) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(TreeRow, {
        row: { id: "fos", parentId: null, icon: SafetyIcon, label: LONG, ...row },
        pos: { level: 2, posInSet: 1, setSize: 1 },
        tabIndex: 0,
        rowRef: () => undefined,
        onKeyDown: () => undefined,
        onFocus: () => undefined,
      }),
    ),
  )

/** The class list of the element whose text is exactly `text`. */
const classOf = (html: string, text: string) =>
  new RegExp(`class="([^"]*)"[^>]*>${text.replace(/[()]/g, "\\$&")}<`).exec(html)?.[1] ?? null

// SolidWorks names such as "Factor of Safety1 (-Max von Mises Stress-)" were cut to
// "Factor of Safety1 (-Max von Mises …": the label truncated instead of wrapping.
describe("TreeRow", () => {
  it("keeps a long name whole: it wraps, never truncates", () => {
    const cls = classOf(render({}), LONG)
    expect(cls).not.toBeNull()
    expect(cls).not.toMatch(/\btruncate\b|\btext-ellipsis\b|\bwhitespace-nowrap\b/)
  })

  it("reserves the hover-only summary's space, so hovering never resizes the tree", () => {
    const cls = classOf(render({ summary: "2 faces" }), "2 faces")
    expect(cls).toMatch(/\binvisible\b/)
    expect(cls).not.toMatch(/(^|\s)hidden\b/)
  })

  // On a selected row the faint summary read 4.49:1 on --brand-soft in light theme. It takes
  // --brand-ink there, a pair test/contrast.test.ts holds to AA.
  it("draws a selected row's summary in the selected ink", () => {
    const cls = classOf(render({ summary: "500 N", selected: true }), "500 N")
    expect(cls).toMatch(/group-aria-selected:text-brand-ink\b/)
  })
})
