import type { Author } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { ActivityPill } from "../../src/components/activity/ActivityDock"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { mockStudy } from "../../src/gallery/seed"
import { PILL_QUIET_MS, PILL_SETTLE_MS } from "../../src/lib/activity"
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
    await expect.element(page.getByText("Claude Code set target safety factor 2.")).toBeVisible()
    const wide = width()

    await client.execute({ cmd: "selection.name", name: "mount", target: "face.top" }, claude)
    await refresh()
    await expect.element(page.getByText("Claude Code named faces.")).toBeVisible()
    expect(width()).toBe(wide)

    useSession.setState({ agentWorking: false })
    await expect.poll(width, { timeout: PILL_QUIET_MS + 2000 }).toBeLessThan(wide)
  })

  // README demos: when the pill faded out, its sentence went at once and the empty box went on
  // fading for 200ms. The sentence stays until the fade has finished.
  it("keeps its sentence until it has faded out", { timeout: PILL_SETTLE_MS + 8000 }, async () => {
    const client = await mockStudy()
    onTestFinished(() => client.close())
    useSession.setState({ agentWorking: false })
    await render(
      <TooltipProvider>
        <div className="flex h-40 w-[336px] flex-col">
          <ActivityPill />
        </div>
      </TooltipProvider>,
    )
    await client.execute({ cmd: "study.set", targetSafetyFactor: 2 }, claude)
    await refresh()
    const sentence = page.getByText("Claude Code set target safety factor 2.")
    await expect.element(sentence).toBeVisible()
    const pill = page.getByRole("button", { name: "Activity" }).element() as HTMLElement

    await expect
      .poll(() => pill.dataset.shown, { timeout: PILL_SETTLE_MS + 2000, interval: 10 })
      .toBe("false")
    expect(Number(getComputedStyle(pill).opacity)).toBeGreaterThan(0)
    expect(pill.textContent).toContain("Claude Code set target safety factor 2.")

    await expect.poll(() => getComputedStyle(pill).opacity, { timeout: 2000 }).toBe("0")
    await expect.element(sentence).not.toBeInTheDocument()
  })
})
