import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { Workspace } from "../../src/components/shell/Workspace"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { checkDesignRules } from "../../src/gallery/design-rules"
import { mockStudy } from "../../src/gallery/seed"
import { BESIDE_MIN_WIDTH } from "../../src/lib/panels"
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
