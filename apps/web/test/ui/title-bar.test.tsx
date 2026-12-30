import type { TabId, TabView } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { TitleBar } from "../../src/components/shell/TitleBar"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { BRACKET_SETUP, mockStudy } from "../../src/gallery/seed"
import { refresh } from "../../src/state/session-store"
import { useTabs } from "../../src/state/tabs-store"

const LONG = "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevC_FINAL_for-FEA_2026-11-28.step"
const tab = (n: number, title: string): TabView => ({
  id: `tab-${n}` as TabId,
  title,
  file: null,
  unsaved: false,
  state: "idle",
  holds: "nothing",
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

  // Undo was named "Undo added force 200 N on the left hole in the base, −Z (Claude)", so an agent looking for an Add
  // button by name pressed Undo. A button is named by its action; what it will move is its
  // description, and its tooltip still says it.
  it("names Undo and Redo by their action, with the change as the description", async () => {
    useTabs.setState({ view: null })
    const client = await mockStudy({
      commands: [
        ...BRACKET_SETUP,
        { cmd: "load.add", kind: "force", target: "hole1", value: "200 N", direction: "-Z" },
      ],
      author: { kind: "agent", name: "Claude" },
    })
    onTestFinished(() => client.close())
    await render(
      <TooltipProvider>
        <TitleBar />
      </TooltipProvider>,
    )
    const undo = page.getByRole("button", { name: "Undo", exact: true })
    await expect.element(undo).toBeEnabled()
    await expect.element(undo).toHaveAccessibleDescription(/^Undo added force 200 N.*\(Claude\)$/)
    await expect.element(page.getByRole("button", { name: "Redo", exact: true })).toBeDisabled()
    expect(page.getByRole("button", { name: /add/i }).elements()).toEqual([])
  })
})
