import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { TreeRow, type TreeRowSpec } from "../src/components/tree/TreeRow"

const LONG = "Factor of Safety1 (Max von Mises Stress)"

const render = (row: Partial<TreeRowSpec>) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(TreeRow, {
        row: { id: "fos", parentId: null, icon: "safety-factor", label: LONG, title: LONG, ...row },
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
    const html = render({ label: "Factor of Safety1", title: LONG })
    expect(classOf(html, "Factor of Safety1")).toMatch(/\btruncate\b/)
    expect(html).toContain(`title="${LONG}"`)
    expect(/role="treeitem"[^>]*class="([^"]*)"/.exec(html)?.[1]).toMatch(/\bh-7\b/)
  })

  // A part file or named set differs at its end, so its row keeps the end and gives way in the
  // middle ("SUP-4471-02_Mou…Bracket_revC.step"); item names still end-truncate.
  it("keeps the end of a file or set name whole", () => {
    const file = "SUP-4471-02_Mounting-Bracket_revC.step"
    const html = render({ label: file, title: file, cut: "middle" })
    expect(html).toContain("data-middle-name")
    expect(classOf(html, "Bracket_revC.step")).toMatch(/\bshrink-0\b/)
    expect(render({ label: LONG, title: LONG })).not.toContain("data-middle-name")
  })

  // The live demo: "Stress1 vonMises", a grey second label on the selected row, is the subtext
  // DESIGN.md bans. The detail is in the row's title, never text beside the name.
  it("puts the detail in the row's title, never beside the name", () => {
    const html = render({ label: "Stress1", title: "Stress1 (von Mises)", selected: true })
    expect(html).toContain('title="Stress1 (von Mises)"')
    expect(html.replace(/title="[^"]*"/g, "")).not.toContain("von Mises")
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

/** The toggle's opening tag, found by its name. */
const toggle = (html: string, name: string) =>
  new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`).exec(html)?.[0] ?? null

// Penpot keeps a toggle that is away from its default visible; Loadpath only dimmed a suppressed
// row (opacity-45), easy to miss on a busy tree. Suppress is a toggle at the row's end.
describe("the suppress toggle", () => {
  it("stays visible and pressed on a suppressed row, named for what a click does", () => {
    const html = render({ label: "Force-1", title: "Force-1", suppressed: true })
    const tag = toggle(html, "Unsuppress Force-1")
    expect(tag).not.toBeNull()
    expect(tag).toMatch(/aria-pressed="true"/)
    expect(tag).not.toMatch(/\binvisible\b/)
  })

  it("is hidden at rest on a row that is not suppressed, until hover or focus", () => {
    const html = render({ label: "Force-1", title: "Force-1", suppressed: false })
    const tag = toggle(html, "Suppress Force-1")
    expect(tag).toMatch(/aria-pressed="false"/)
    expect(tag).toMatch(/\binvisible\b/)
    expect(tag).toMatch(/group-hover:visible/)
  })

  it("is not offered on rows that cannot be suppressed", () => {
    expect(render({ label: "Mesh", title: "Mesh" })).not.toMatch(/Suppress/)
  })
})
