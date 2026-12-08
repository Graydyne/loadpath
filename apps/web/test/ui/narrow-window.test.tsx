import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { Workspace } from "../../src/components/shell/Workspace"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { checkDesignRules } from "../../src/gallery/design-rules"
import { mockStudy } from "../../src/gallery/seed"
import { BESIDE_MIN_WIDTH } from "../../src/lib/panels"
import { useDesktop } from "../../src/state/desktop-store"
import { useUi } from "../../src/state/ui-store"

/*
 * The whole workspace in small windows: 440 px wide (a narrow browser tab, a phone held upright)
 * and either side of where the docks stop fitting side by side. Every floating panel stays on the
 * canvas, none covers another, and the study tree, the open panel and the command bar can all be
 * reached. Checked with the design rules the states gallery runs (src/gallery/design-rules.ts), so
 * the rules and this test cannot drift apart.
 */

const HEIGHT = 800
const WIDTHS = [440, BESIDE_MIN_WIDTH - 1, BESIDE_MIN_WIDTH]
const LAYOUT_RULES = new Set(["panels-fit", "overlays-apart", "text-off-panels", "text-in-its-box"])
const FRESH = useUi.getState()

async function mountAt(width: number, opts: { readonly run: boolean }) {
  await page.viewport(width, HEIGHT)
  localStorage.clear()
  useUi.setState(FRESH, true)
  const client = await mockStudy(opts)
  onTestFinished(() => client.close())
  await render(
    <TooltipProvider>
      <div className="dark">
        <Workspace />
      </div>
    </TooltipProvider>,
  )
}

/** The design rules about where panels sit, as the states gallery reports them. */
const layoutViolations = () =>
  checkDesignRules(document.body)
    .filter((v) => LAYOUT_RULES.has(v.rule))
    .map((v) => `${v.rule}: ${v.where} ${v.message}`)

/** Whether the element lies wholly inside the window. */
const onScreen = (el: Element) => {
  const r = el.getBoundingClientRect()
  return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= HEIGHT
}

const tree = () => page.getByRole("region", { name: "Study tree" })
const commands = () => page.getByRole("navigation", { name: "Commands" })

describe.each(WIDTHS)("a %i px window", (width) => {
  it("keeps the tree, the verdict and the command bar on screen after a run", async () => {
    await mountAt(width, { run: true })
    const verdict = page.getByRole("complementary", { name: "Verdict" })
    await expect.element(tree()).toBeVisible()
    await expect.element(verdict).toBeVisible()
    await expect.poll(() => layoutViolations()).toEqual([])
    for (const el of [tree(), verdict, commands()]) expect(onScreen(el.element())).toBe(true)
  })

  it("keeps the properties panel and the tree on screen while editing", async () => {
    await mountAt(width, { run: false })
    useUi.getState().openEditor({ kind: "material" })
    const panel = page.getByRole("complementary", { name: "Properties" })
    await expect.element(panel).toBeVisible()
    await expect.poll(() => layoutViolations()).toEqual([])
    for (const el of [tree(), panel, commands()]) expect(onScreen(el.element())).toBe(true)
  })
})

/** Whether two boxes share more than a pixel each way. */
const overlap = (a: DOMRect, b: DOMRect) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1

/** How many lines the element's own words take: one per distinct line box of its text. */
const linesOf = (el: Element) => {
  const tops = new Set<number>()
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
    if ((n.textContent ?? "").trim() === "") continue
    const range = document.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top))
  }
  return tops.size
}

/** A title bar control by name, for the failure message. */
const nameOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? ""

describe.each(WIDTHS)("the title bar in a %i px window", (width) => {
  it("keeps every control on one line, inside the bar and apart from the others", async () => {
    // With the update button too, the widest the bar gets: "Downloading 42%".
    useDesktop.setState({
      update: { running: "0.1.0", update: { state: "downloading", version: "0.2.0", percent: 42 } },
    })
    onTestFinished(() => useDesktop.setState({ update: null }))
    await mountAt(width, { run: true })
    await expect.element(tree()).toBeVisible()
    const bar = document.querySelector("header[data-drag-region]")
    if (bar === null) throw new Error("no title bar")
    const box = bar.getBoundingClientRect()
    const parts = [...bar.querySelectorAll("button, p, [tabindex]")].filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && el.parentElement?.closest("button, p, [tabindex]") === null
    })
    expect(parts.length).toBeGreaterThan(4)
    for (const el of parts) {
      const r = el.getBoundingClientRect()
      expect(r.left >= box.left - 1 && r.right <= box.right + 1, `${nameOf(el)} inside`).toBe(true)
      expect(linesOf(el), `${nameOf(el)} on one line`).toBeLessThanOrEqual(1)
      // Words that spill out of their own box run over their neighbours.
      expect(el.scrollWidth <= el.clientWidth + 1, `${nameOf(el)} holds its words`).toBe(true)
    }
    for (const [i, a] of parts.entries())
      for (const b of parts.slice(i + 1))
        expect(
          overlap(a.getBoundingClientRect(), b.getBoundingClientRect()),
          `${nameOf(a)} / ${nameOf(b)}`,
        ).toBe(false)
  })
})

describe.each(WIDTHS)("the view in a %i px window", (width) => {
  it("keeps the axis triad clear of the view toolbar and the panels", async () => {
    await mountAt(width, { run: true })
    await expect.element(tree()).toBeVisible()
    const triad = page.getByRole("img", { name: /^Axes/ }).element().getBoundingClientRect()
    const bar = page.getByRole("group", { name: "View" }).element().getBoundingClientRect()
    expect(overlap(triad, bar)).toBe(false)
    for (const panel of document.querySelectorAll("[data-overlay-panels] > *"))
      expect(overlap(triad, panel.getBoundingClientRect())).toBe(false)
    expect(onScreen(page.getByRole("img", { name: /^Axes/ }).element())).toBe(true)
  })

  it("shows the keys for picking faces while a load is edited", async () => {
    await mountAt(width, { run: false })
    useUi.getState().openEditor({ kind: "load", target: { new: "force" } })
    const hint = page.getByRole("status").filter({ hasText: "Click faces to add or remove them" })
    await expect.element(hint).toBeVisible()
    expect(onScreen(hint.element())).toBe(true)
    await expect.poll(() => layoutViolations()).toEqual([])
  })
})

describe("a 440 px window", () => {
  it("stacks the open panel under the tree", async () => {
    await mountAt(440, { run: true })
    const verdict = page.getByRole("complementary", { name: "Verdict" })
    await expect.element(verdict).toBeVisible()
    expect(verdict.element().getBoundingClientRect().top).toBeGreaterThan(
      tree().element().getBoundingClientRect().bottom,
    )
  })
})
