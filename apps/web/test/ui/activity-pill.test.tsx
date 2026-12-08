import type { Author } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { ActivityPill } from "../../src/components/activity/ActivityDock"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { mockStudy } from "../../src/gallery/seed"
import { PILL_QUIET_MS } from "../../src/lib/activity"
import { refresh, useSession } from "../../src/state/session-store"

const claude: Author = { kind: "agent", name: "Claude Code" }
const width = () =>
  page.getByRole("button", { name: "Activity" }).element().getBoundingClientRect().width

// The pill's sentence changes with each step an agent takes; its width jumped in and out under
// the pointer. While the agent works it only grows, and it settles once activity is quiet.
describe("the activity pill", () => {
  it("does not shrink while the agent works, then settles to its sentence", async () => {
    const client = await mockStudy()
    onTestFinished(() => client.close())
    useSession.setState({ agentWorking: true })
    await render(
      <TooltipProvider>
        <div className="flex h-40 w-[336px] flex-col">
          <ActivityPill />
        </div>
      </TooltipProvider>,
    )
    await client.execute({ cmd: "study.set", targetSafetyFactor: 2 }, claude)
    await refresh()
    await expect.element(page.getByText("Claude Code changed study settings.")).toBeVisible()
    const wide = width()

    await client.execute({ cmd: "selection.name", name: "mount", target: "face.top" }, claude)
    await refresh()
    await expect.element(page.getByText("Claude Code named faces.")).toBeVisible()
    expect(width()).toBe(wide)

    useSession.setState({ agentWorking: false })
    await expect.poll(width, { timeout: PILL_QUIET_MS + 2000 }).toBeLessThan(wide)
  })
})
