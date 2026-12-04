import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { TreeRow, type TreeRowSpec } from "../src/components/tree/TreeRow"

const LONG = "Factor of Safety1 (-Max von Mises Stress-)"

const render = (row: Partial<TreeRowSpec>) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(TreeRow, {
        row: { id: "fos", parentId: null, icon: "safety-factor", label: LONG, ...row },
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

// Audit #6: names wrapped to two and three lines ("l-bracket.step (-no material-)"), so rows were
// taller than the 28px DESIGN.md sets. A row is one line: the name truncates, the full name is the
// row's title, and the "(-note-)" is hover-only secondary text.
describe("TreeRow", () => {
  it("is one 28px line: the name truncates and the row's title carries it whole", () => {
    const html = render({ label: "Factor of Safety1", name: LONG })
    expect(classOf(html, "Factor of Safety1")).toMatch(/\btruncate\b/)
    expect(html).toContain(`title="${LONG}"`)
    expect(/role="treeitem"[^>]*class="([^"]*)"/.exec(html)?.[1]).toMatch(/\bh-7\b/)
  })

  // The live demo: "Stress1 vonMises", a grey second label on the selected row, is the subtext
  // DESIGN.md bans. The summary is the row's tooltip, never text beside the name.
  it("puts the summary in the row's title, never beside the name", () => {
    const html = render({ label: "Stress1", name: "Stress1", summary: "vonMises", selected: true })
    expect(html).toContain('title="Stress1 (vonMises)"')
    expect(html.replace(/title="[^"]*"/g, "")).not.toContain("vonMises")
  })

  // The live demo: a check drawn over the Mesh icon, a half-drawn spinner in place of the Results
  // icon. Status goes in the fixed slot on the right; the icon is always the icon.
  it("keeps the icon whole and puts status in the slot on the right", () => {
    for (const status of ["busy", "done-unseen"] as const) {
      const html = render({ label: "Mesh", icon: "mesh", status })
      const icon = html.indexOf("lucide")
      const label = html.indexOf(">Mesh<")
      expect(icon).toBeGreaterThan(-1)
      // Nothing between the icon and the name: the status mark comes after the name.
      const between = html.slice(icon, label)
      expect(between, status).not.toMatch(/Running|aria-label="Done"/)
      expect(html.slice(label), status).toMatch(/Running|aria-label="Done"/)
    }
  })
})
