import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import type { Author } from "@loadpath/contracts"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { commandById } from "../src/lib/commands"
import { VerdictCard } from "../src/components/verdict/VerdictCard"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"
import { useUi } from "../src/state/ui-store"

// The user's live screenshot (audit #8): an agent reran a changed study, and at "Singularities 70%"
// the verdict still said "The study changed after this run." beside a Run again button. The card
// is read here from the live session core, mid-run, as the app shows it.

const claude: Author = { kind: "agent", name: "Claude" }
const settle = () => new Promise((r) => setTimeout(r, 5))

function card(): string {
  const snap = useSession.getState().snapshot
  if (!snap) throw new Error("no snapshot")
  Object.assign(useSession.getInitialState(), useSession.getState())
  Object.assign(useUi.getInitialState(), useUi.getState())
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(VerdictCard, { snap })),
  )
}

afterEach(() => attachClient(new MockSessionClient()))

describe("the verdict card during a rerun", () => {
  it("says the changed study is running, and offers no second run", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 1500 })
    attachClient(c)
    await refresh()
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const)
      expect((await exec(cmd)).ok).toBe(true)
    expect((await exec({ cmd: "study.run" })).ok).toBe(true)
    expect((await exec({ cmd: "material.assign", material: "steel-a36" })).ok).toBe(true)
    for (let i = 0; i < 5; i++) await settle()
    expect(card()).toContain("Run again")

    const rerun = c.execute({ cmd: "study.run" }, claude)
    for (let i = 0; i < 40 && useSession.getState().snapshot?.run.state !== "busy"; i++) {
      await settle()
      await refresh()
    }
    expect(
      useSession.getState().snapshot?.run.state,
      JSON.stringify(await Promise.race([rerun, settle()])),
    ).toBe("busy")
    const html = card()
    expect(html).not.toContain("Run again")
    expect(html).toContain("Running the changed study")
    // Seen mid-run: stop the rerun rather than wait out its 1.5 s.
    expect((await c.execute({ cmd: "study.cancel" }, claude)).ok).toBe(true)
    expect(await rerun).toMatchObject({ ok: false, error: { code: "RunCancelled" } })
    c.close()
  })
})

describe("the verdict card's report action", () => {
  // DESIGN.md Copy: every action names a verb and its object. The card shows the command's label.
  it("reads Open report, the same words as the command", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    attachClient(c)
    await refresh()
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      { cmd: "study.run" },
    ] as const)
      expect((await exec(cmd)).ok).toBe(true)
    for (let i = 0; i < 40 && !useSession.getState().snapshot?.results; i++) {
      await settle()
      await refresh()
    }
    expect(commandById("report.open").label).toBe("Open report")
    expect(card()).toMatch(/<button[^>]*>Open report<\/button>/)
    c.close()
  })
})
