import type { TabId, TabView } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { TitleBar } from "../../src/components/shell/TitleBar"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { mockStudy } from "../../src/gallery/seed"
import { refresh } from "../../src/state/session-store"
import { useTabs } from "../../src/state/tabs-store"

const LONG = "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevC_FINAL_for-FEA_2026-11-28.step"
const tab = (n: number, title: string): TabView => ({
  id: `tab-${n}` as TabId,
  title,
  file: null,
  unsaved: false,
  state: "idle",
})

const leftOf = (name: RegExp) => () =>
  Math.round(page.getByRole("button", { name }).element().getBoundingClientRect().left)

// Undo and Redo sat after the file name, so they moved when a part opened, its name changed or
// the tabs came in: the pointer aimed at Undo found the breadcrumb. They follow the logo now.
describe("the title bar", () => {
  it("keeps Undo and Redo in place whatever file or tabs it shows", async () => {
    useTabs.setState({ view: null })
    const client = await mockStudy({ commands: [] })
    onTestFinished(() => {
      client.close()
      useTabs.setState({ view: null })
    })
    await render(
      <TooltipProvider>
        <div className="w-[1200px]">
          <TitleBar />
        </div>
      </TooltipProvider>,
    )
    const undo = leftOf(/^Undo/)
    const redo = leftOf(/^Redo/)
    const before = [undo(), redo()]

    await client.execute({ cmd: "geometry.import", path: LONG }, { kind: "human", name: "You" })
    await refresh()
    await expect.element(page.getByTitle(LONG)).toBeVisible()
    expect([undo(), redo()]).toEqual(before)

    useTabs.setState({
      view: {
        before: [tab(1, LONG)],
        shown: tab(2, "shelf.loadpath"),
        after: [],
        canReopen: false,
      },
    })
    await expect.element(page.getByRole("tablist")).toBeVisible()
    expect([undo(), redo()]).toEqual(before)
  })
})
