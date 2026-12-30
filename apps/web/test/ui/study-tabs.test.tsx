import type { TabId, TabView } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { StudyTabs } from "../../src/components/shell/StudyTabs"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { useTabs } from "../../src/state/tabs-store"

const tab = (n: number, over: Partial<TabView>): TabView => ({
  id: `tab-${n}` as TabId,
  title: `Study ${n}`,
  file: null,
  unsaved: false,
  state: "idle",
  holds: over.file === undefined ? "nothing" : "study",
  ...over,
})

// A screen reader read the lobby tab as "Projects Close Projects": the tab took its name from
// everything in it, its close button too.
describe("a study tab's accessible name", () => {
  it("is the tab's name, with its state, and not its close button's", async () => {
    useTabs.setState({
      view: {
        before: [tab(1, {})],
        shown: tab(2, { title: "l-bracket", file: "/p/l-bracket.loadpath.json", unsaved: true }),
        after: [tab(3, { title: "hook", file: "/p/hook.loadpath.json", state: "running" })],
        canReopen: false,
      },
    })
    onTestFinished(() => useTabs.setState({ view: null }))
    await render(
      <TooltipProvider>
        <StudyTabs />
      </TooltipProvider>,
    )
    const names = page
      .getByRole("tab")
      .elements()
      .map((t) => t.getAttribute("aria-label"))
    expect(names).toEqual(["Projects", "l-bracket, unsaved", "hook, running"])
    await expect.element(page.getByRole("tab", { name: "Projects", exact: true })).toBeVisible()
    await expect.element(page.getByRole("button", { name: "Close l-bracket" })).toBeInTheDocument()
  })
})
