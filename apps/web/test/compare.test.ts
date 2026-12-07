import { afterEach, describe, expect, it } from "vitest"
import { type Author, runBrief, runCaption } from "@loadpath/contracts"
import { sharedRange } from "@loadpath/viewport"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { commandById, type Ctx } from "../src/lib/commands"
import { compareWaiting, comparedFields, differenceBlocked } from "../src/lib/compare"
import { plotField } from "../src/lib/plot"
import { attachClient, exec, refresh, useSession, wantPrevious } from "../src/state/session-store"
import { useUi } from "../src/state/ui-store"
import { applyViewEvent } from "../src/state/viewer-sync"

/*
 * Compare with previous run in the app, on the demo session: the command waits for a second run,
 * an agent's view.set compare turns the view on, and the two plots share one legend range, the
 * span of both runs, as the side-by-side picture (`sharedRange`) draws them.
 */

const claude: Author = { kind: "agent", name: "Claude" }
const settle = () => new Promise((r) => setTimeout(r, 5))

afterEach(() => {
  wantPrevious(false)
  attachClient(new MockSessionClient())
})

const ctx = (): Ctx =>
  ({
    snap: useSession.getState().snapshot,
    job: null,
    ui: useUi.getState(),
  }) as unknown as Ctx

async function twoRuns() {
  attachClient(new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }))
  await refresh()
  for (const cmd of [
    { cmd: "geometry.import", path: "l-bracket.step" },
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    { cmd: "study.run" },
  ] as const)
    expect((await exec(cmd)).ok).toBe(true)
  await refresh()
  const compare = commandById("results.compare")
  const before = compare.disabledReason?.(ctx())
  expect((await exec({ cmd: "item.update", id: "load-1", patch: { value: "1000 N" } })).ok).toBe(
    true,
  )
  expect((await exec({ cmd: "study.run" })).ok).toBe(true)
  await refresh()
  return { before }
}

describe("compare with previous run", () => {
  it("waits for a second run, then compares the two", async () => {
    const { before } = await twoRuns()
    expect(before).toBe(
      "There is no earlier run to compare with. Change the study and run it again.",
    )
    expect(commandById("results.compare").disabledReason?.(ctx())).toBeNull()
    const previous = useSession.getState().snapshot?.previousResults
    expect(previous?.comparison.sentence).toMatch(/peak stress .* → .* MPa/)
    expect(previous?.comparison.differenceUnavailable).toBeNull()
  })

  it("turns on when an agent sets view.set compare", async () => {
    await twoRuns()
    applyViewEvent({ type: "view.set", author: claude, compare: "side-by-side" })
    expect(useUi.getState().compare).toBe("side-by-side")
    applyViewEvent({ type: "view.set", author: claude, compare: null })
    expect(useUi.getState().compare).toBeNull()
  })

  it("draws both runs on one legend range, the span of both", async () => {
    await twoRuns()
    wantPrevious(true)
    for (let i = 0; i < 40 && useSession.getState().previous === null; i++) await settle()
    const s = useSession.getState()
    const snap = s.snapshot
    const [current, previous] = [s.results, s.previous]
    const before = snap?.previousResults
    if (!snap?.results || !before || current === null || previous === null)
      throw new Error("both runs' scenes should load")
    const view = { deformation: null, range: "auto" } as const
    const pair = comparedFields(
      "vonMises",
      { scene: previous, summary: before.summary },
      { scene: current, summary: snap.results.summary },
      view,
    )
    const one = plotField("vonMises", previous, before.summary, view)
    const two = plotField("vonMises", current, snap.results.summary, view)
    if (pair === null || one === null || two === null) throw new Error("no plots")
    expect(pair.previous.model.range).toEqual(pair.current.model.range)
    expect(pair.current.model.range).toEqual(sharedRange(one.model, two.model))
    expect(pair.current.model.notes.map((n) => n.text)).toContain("One scale for both runs")
    // Captions in the server's words.
    expect(runCaption("Previous run", runBrief(before.summary, before.finishedAt))).toMatch(
      /^Previous run: /,
    )
    // A plot no difference is drawn for says so.
    expect(differenceBlocked("error", before)).toMatch(/von Mises stress, displacement/)
    expect(differenceBlocked("vonMises", before)).toBeNull()
  })

  it("says nothing is loading when there is no earlier run", async () => {
    attachClient(new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }))
    await refresh()
    // The banner above says there is no earlier run; the middle of the view adds nothing.
    expect(compareWaiting("vonMises", null)).toBeNull()
    expect(compareWaiting(null, null)).toBeNull()
    const { before } = await twoRuns()
    expect(before).not.toBeNull()
    const previous = useSession.getState().snapshot?.previousResults ?? null
    if (previous === null) throw new Error("a second run keeps the first")
    expect(compareWaiting("vonMises", previous)).toBe("Loading the previous run's results.")
    expect(compareWaiting(null, previous)).toBe("Show a result plot to compare the two runs.")
    expect(compareWaiting("vonMises", { ...previous, skin: null })).toMatch(/were not kept/)
  })
})
