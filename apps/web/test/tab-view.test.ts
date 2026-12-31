import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { attachClient, useSession } from "../src/state/session-store"
import { useUi } from "../src/state/ui-store"
import { claude, twoTabs } from "./two-tabs"

/*
 * How each tab's results are looked at (probes, the section, the comparison) stays with that tab:
 * put away when another is shown, back when it is, and only as far as it still fits the study.
 */

type Tabs = Awaited<ReturnType<typeof twoTabs>>

const SETUP = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
] as const
const RUN = { cmd: "study.run" } as const
const THIN = "solidcraft://l-bracket?t=5&fillet=3"
const THICK = "solidcraft://l-bracket?t=7&fillet=5"

/** Two solved tabs with different parts, the first run twice, so it has a run to compare with. */
async function solvedTabs(): Promise<Tabs> {
  const t = await twoTabs()
  for (const [n, path] of [
    [1, THIN],
    [2, THICK],
  ] as const) {
    for (const cmd of [{ cmd: "geometry.import", path } as const, ...SETUP, RUN])
      expect((await t.sessions[n].execute(cmd, claude)).ok).toBe(true)
  }
  await runAgain(t, "steel-a36")
  await arrived(t, 1)
  return t
}

/** An agent changes tab 1's study and runs it: another run of the same part. */
async function runAgain(t: Tabs, material: "steel-a36" | "al-6061-t6") {
  for (const cmd of [{ cmd: "material.assign", material } as const, RUN])
    expect((await t.sessions[1].execute(cmd, claude)).ok).toBe(true)
}

/** Wait until tab `n`'s study is the one on screen. */
async function arrived(t: Tabs, n: 1 | 2) {
  const reply = await t.sessions[n].snapshot()
  if (!reply.ok) throw new Error(reply.error.message)
  await vi.waitFor(() => {
    const s = useSession.getState()
    expect(s.session).toBe(reply.snapshot.session)
    expect(s.snapshot?.version).toBe(reply.snapshot.version)
  })
}

const show = async (t: Tabs, n: 1 | 2) => {
  t.show(n)
  await arrived(t, n)
}

const PROBE = { id: 1, resultKey: "run", nodes: [0, 1, 2], weights: [1, 0, 0] } as const
const IN_SECTION = { id: 2, volumeKey: "run", nodes: [0, 1], weights: [0.5, 0.5] } as const
const CLIP = { normal: "+X" } as const

/** Look at the shown results every way there is. */
const lookAround = () => {
  const ui = useUi.getState()
  ui.addProbe(PROBE)
  ui.addSectionProbe(IN_SECTION)
  ui.setClip(CLIP)
  ui.setCompare("difference")
}

const view = () => {
  const { probes, sectionProbes, clip, compare } = useUi.getState()
  return { probes, sectionProbes, clip, compare }
}
const LOOKED = { probes: [PROBE], sectionProbes: [IN_SECTION], clip: CLIP, compare: "difference" }
const CLEAN = { probes: [], sectionProbes: [], clip: null, compare: null }

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  vi.restoreAllMocks()
  attachClient(new MockSessionClient())
})

describe("a tab's view of its results", () => {
  it("stays with its tab, and is there again on coming back", async () => {
    const t = await solvedTabs()
    lookAround()
    t.show(2)
    // At once, before the other study is read: a probe never marks a point on another part.
    expect(view()).toEqual(CLEAN)
    await arrived(t, 2)
    expect(view()).toEqual(CLEAN)
    useUi.getState().setClip({ normal: "-Z" })
    await show(t, 1)
    expect(view()).toEqual(LOOKED)
    await show(t, 2)
    expect(view()).toEqual({ ...CLEAN, clip: { normal: "-Z" } })
  })

  it("survives going past a tab before its study was read", async () => {
    const t = await solvedTabs()
    lookAround()
    t.show(2)
    t.show(1)
    t.show(2)
    await arrived(t, 2)
    expect(view()).toEqual(CLEAN)
    await show(t, 1)
    expect(view()).toEqual(LOOKED)
  })

  it("loses its probes when an agent ran the study in the background", async () => {
    const t = await solvedTabs()
    lookAround()
    await show(t, 2)
    await runAgain(t, "al-6061-t6")
    await show(t, 1)
    expect(view()).toEqual({ ...LOOKED, probes: [], sectionProbes: [] })
  })

  it("loses its probes and its section when the part was replaced", async () => {
    const t = await solvedTabs()
    lookAround()
    await show(t, 2)
    const replaced = await t.sessions[1].execute({ cmd: "geometry.import", path: THICK }, claude)
    expect(replaced.ok).toBe(true)
    await show(t, 1)
    expect(view()).toMatchObject({ probes: [], sectionProbes: [], clip: null })
  })

  it("stops comparing when there is no earlier run left", async () => {
    const t = await solvedTabs()
    lookAround()
    await show(t, 2)
    const real = t.sessions[1].snapshot.bind(t.sessions[1])
    vi.spyOn(t.sessions[1], "snapshot").mockImplementation(async () => {
      const reply = await real()
      return reply.ok ? { ...reply, snapshot: { ...reply.snapshot, previousResults: null } } : reply
    })
    await show(t, 1)
    expect(view()).toEqual({ ...LOOKED, compare: null })
  })

  it("is forgotten when its tab closes", async () => {
    const t = await solvedTabs()
    lookAround()
    await show(t, 2)
    t.keepOnly(2)
    await show(t, 1)
    expect(view()).toEqual(CLEAN)
  })

  it("is forgotten when its tab closes while shown", async () => {
    const t = await solvedTabs()
    lookAround()
    t.keepOnly(2)
    await arrived(t, 2)
    expect(view()).toEqual(CLEAN)
    await show(t, 1)
    expect(view()).toEqual(CLEAN)
  })

  // Every study names its first proposal "p-1": one closed here hid the other tab's.
  it("keeps a closed proposal closed in its own tab only", async () => {
    const t = await solvedTabs()
    useUi.getState().dismissProposal("p-1")
    await show(t, 2)
    expect(useUi.getState().dismissedProposal).toBeNull()
    await show(t, 1)
    expect(useUi.getState().dismissedProposal).toBe("p-1")
  })

  it("leaves the plot, its colours and the theme as they are for every tab", async () => {
    const t = await solvedTabs()
    const ui = useUi.getState()
    ui.showPlot("displacement")
    ui.setTheme("light")
    ui.toggleColormap()
    const { plot, theme, colormap } = useUi.getState()
    await show(t, 2)
    expect(useUi.getState()).toMatchObject({ plot, theme, colormap })
  })
})
