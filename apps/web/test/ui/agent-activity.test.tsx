import { useState } from "react"
import type { Author, CommandJson } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page, userEvent } from "vitest/browser"
import { render } from "vitest-browser-react"
import { ActivityFeed } from "../../src/components/activity/ActivityFeed"
import { TitleBar } from "../../src/components/shell/TitleBar"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { VerdictPanel } from "../../src/components/verdict/VerdictCard"
import { MockSessionClient } from "../../src/client/mock/mock-session"
import { BRACKET_SETUP, mockStudy } from "../../src/gallery/seed"
import { checkDesignRules } from "../../src/gallery/design-rules"
import {
  EQUILIBRIUM_FAIL,
  checksWith,
  criteriaOf,
  snapshotFixture,
  summaryFixture,
} from "../../src/gallery/fixtures"
import { activityItems } from "../../src/lib/activity"
import { TOOL_ROWS_SHOWN } from "../../src/lib/tool-rows"
import { attachClient, refresh, useSession } from "../../src/state/session-store"
import { useTabs } from "../../src/state/tabs-store"

const claude: Author = { kind: "agent", name: "Claude Code" }

/** The feed as the right column shows it, reading the stores. */
function Feed() {
  const snap = useSession((s) => s.snapshot)
  const events = useSession((s) => s.activity)
  if (snap === null) return null
  return (
    <div className="flex h-[480px] w-[336px] flex-col">
      <ActivityFeed
        snap={snap}
        entries={activityItems(snap.history, events)}
        onClose={() => undefined}
      />
    </div>
  )
}

async function mountFeed(agentCommands: readonly CommandJson[]) {
  const client = await mockStudy()
  onTestFinished(() => client.close())
  for (const cmd of agentCommands) await client.execute(cmd, claude)
  await refresh()
  const screen = await render(
    <TooltipProvider>
      <Feed />
    </TooltipProvider>,
  )
  return { client, screen }
}

const rowNamed = (name: RegExp) => page.getByRole("button", { name })

describe("the activity feed's tool rows", () => {
  it("says each action in words and opens to its call from the keyboard", async () => {
    await mountFeed([
      { cmd: "load.add", kind: "force", target: "hole3", value: "147 N", direction: "-Z" },
    ])
    // The row says the change in plain words: the place on the part, never the item's id.
    const row = rowNamed(
      /Claude Code \(agent\) Added force 147 N on the right hole in the base, −Z/,
    )
    await expect.element(row).toBeVisible()
    await expect.element(row).toHaveAttribute("aria-expanded", "false")
    // No face ids and no command ids on the row itself.
    expect(row.element().textContent).not.toMatch(/face\.\d|load\.add/)

    ;(row.element() as HTMLElement).focus()
    await userEvent.keyboard("{Enter}")
    await expect.element(row).toHaveAttribute("aria-expanded", "true")
    await expect.element(page.getByText("load.add", { exact: true })).toBeVisible()
    await expect.element(page.getByText(/value: "147 N"/)).toBeVisible()

    await userEvent.keyboard(" ")
    await expect.element(row).toHaveAttribute("aria-expanded", "false")
  })

  it("says why a run failed on the row, without opening it", async () => {
    await mountFeed([])
    useSession.setState((s) => ({
      activity: [
        ...s.activity,
        {
          kind: "run-failed",
          id: "f-test",
          at: new Date().toISOString(),
          by: claude,
          error: {
            code: "MeshingFailed",
            retry: "safe",
            message: "The mesher could not mesh the fillet.",
            fix: "Refine the mesh there.",
          },
        },
      ],
    }))
    await expect
      .element(page.getByText(/Failed: The mesher could not mesh the fillet/))
      .toBeVisible()
    await expect.element(page.getByRole("img", { name: "Failed" })).toBeInTheDocument()
  })

  it("lists only the newest rows of a long session and says where the rest are", async () => {
    const many = Array.from({ length: TOOL_ROWS_SHOWN + 20 }, (_, i): CommandJson => ({
      cmd: "study.set",
      targetSafetyFactor: 1.5 + i / 100,
    }))
    await mountFeed(many)
    const list = page.getByRole("list", { name: "Actions" })
    await expect.element(list).toBeVisible()
    expect(list.element().querySelectorAll(":scope > li")).toHaveLength(TOOL_ROWS_SHOWN)
    await expect.element(page.getByText(/earlier actions are in the study history/)).toBeVisible()
  })

  it("keeps a long target name inside the row", async () => {
    const name = "holes.root-bolts_lower-mounting-flange_inboard-row_revC_drawing-4471"
    await mountFeed([
      {
        cmd: "selection.name",
        name,
        target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
      },
      { cmd: "support.add", kind: "fixed", target: name },
    ])
    const row = rowNamed(/Claude Code \(agent\) Added fixed support on /)
    await expect.element(row).toBeVisible()
    const li = row.element().closest("li")
    if (li === null) throw new Error("no row")
    expect(li.scrollWidth).toBeLessThanOrEqual(li.clientWidth)
  })
})

function Card({ failing }: { failing: boolean }) {
  const [open, setOpen] = useState(false)
  const snap = snapshotFixture({
    criteria: criteriaOf(2),
    results: summaryFixture({
      criteria: criteriaOf(2),
      vonMises: 54.31,
      displacement: 0.0886,
      checks: failing ? checksWith(EQUILIBRIUM_FAIL) : checksWith(),
    }),
  })
  return (
    <TooltipProvider>
      <div className="w-[336px]">
        <VerdictPanel snap={snap} open={open} onOpenChange={setOpen} canFillet={false} />
      </div>
    </TooltipProvider>
  )
}

describe("the verdict's trust checks as steps", () => {
  it("opens from Trusted, each check closed until asked, saying what was checked", async () => {
    await render(<Card failing={false} />)
    await page.getByRole("button", { name: /^Trusted/ }).click()
    const steps = page.getByRole("list", { name: "Quality checks" })
    await expect.element(steps).toBeVisible()
    const equilibrium = page.getByRole("button", { name: /^Equilibrium/ })
    await expect.element(equilibrium).toHaveAttribute("aria-expanded", "false")
    await equilibrium.click()
    await expect.element(page.getByText(/Reactions balance the applied loads within/)).toBeVisible()
  })

  it("names the failed check, whose reason the card's lead gives once", async () => {
    await render(<Card failing />)
    await page.getByRole("button", { name: /^Not trusted/ }).click()
    const steps = page.getByRole("list", { name: "Quality checks" })
    await expect.element(steps.getByText("Equilibrium")).toBeVisible()
    await expect
      .element(steps.getByRole("button", { name: /^Equilibrium/ }))
      .not.toBeInTheDocument()
    expect(page.getByText(/the solution is not in equilibrium/).elements()).toHaveLength(1)
  })
})

describe("a working agent in the title bar", () => {
  // Stop cancels the agent's run the way the Run control's square does: it asks, then sends
  // study.cancel, and the session says the person cancelled it.
  it("offers Stop while the agent's run goes, and Stop cancels it", async () => {
    useTabs.setState({ view: null })
    const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 20_000 })
    attachClient(client)
    onTestFinished(() => client.close())
    for (const cmd of BRACKET_SETUP) await client.execute(cmd, claude)
    await refresh()
    await render(
      <TooltipProvider>
        <div className="w-[1200px]">
          <TitleBar />
        </div>
      </TooltipProvider>,
    )
    await expect.element(page.getByRole("button", { name: /^Stop/ })).not.toBeInTheDocument()

    const running = client.execute({ cmd: "study.run" }, claude)
    const stop = page.getByRole("button", { name: /^Stop/ })
    await expect.element(stop).toBeVisible()
    await expect.element(page.getByRole("button", { name: /Claude Code\s*working/ })).toBeVisible()

    await stop.click()
    await page.getByRole("button", { name: "Cancel run" }).click()
    const r = await running
    expect(r.ok ? null : r.error.code).toBe("RunCancelled")
    await expect
      .poll(() => useSession.getState().activity.find((a) => a.kind === "run-cancelled"))
      .toMatchObject({ by: { kind: "human" } })
    await expect.element(stop).not.toBeInTheDocument()
  })
})

describe("the copy rules", () => {
  // A row's call shows the command verbatim; anywhere else a command id is a bug.
  it("let code show a command id, and catch one in words", async () => {
    const screen = await render(
      <div>
        <p>
          Tool <code>support.add</code>
        </p>
        <p>Claude ran study.run</p>
      </div>,
    )
    const ids = checkDesignRules(screen.container).filter((v) => v.rule === "no-command-ids")
    expect(ids.map((v) => v.text)).toEqual(["Claude ran study.run"])
  })
})
