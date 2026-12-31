import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast as sonner } from "sonner"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { attachClient, exec, importingIn, refresh, useSession } from "../src/state/session-store"
import { shownTab } from "../src/state/tabs-store"
import { useUi } from "../src/state/ui-store"
import { claude, twoTabs } from "./two-tabs"

/*
 * Two study tabs over two real sessions, behind the app's one connection, which follows the shown
 * tab as the server routes it. What one tab was doing (a part opening, an agent's batch, its
 * timers, a refused run) must never show on the other.
 */

/** Something to wait at until it is opened. */
const gate = () => {
  const waiting = new Set<() => void>()
  return {
    pass: () => new Promise<void>((go) => waiting.add(go)),
    open: () => {
      for (const go of waiting) go()
    },
  }
}

/** Make `session` answer its commands only once the returned function is called. */
const hold = (session: MockSessionClient): (() => void) => {
  const { pass, open } = gate()
  const real = session.execute.bind(session)
  vi.spyOn(session, "execute").mockImplementation(async (cmd, by) => {
    await pass()
    return real(cmd, by)
  })
  return open
}

const importing = () => importingIn(useSession.getState(), shownTab())
const PART = { cmd: "geometry.import", path: "l-bracket.step" } as const
const FIXED = { cmd: "support.add", kind: "fixed", target: "hole1" } as const
const force = (value: string) =>
  ({ cmd: "load.add", kind: "force", target: "hole3", value, direction: "-Z" }) as const

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  vi.restoreAllMocks()
  attachClient(new MockSessionClient())
})

describe("switching tabs", () => {
  it("says a part is opening on the tab that opens it, and on no other", async () => {
    const t = await twoTabs()
    const answer = hold(t.sessions[1])
    const opening = exec(PART)
    expect(importing()).toBe(true)
    t.show(2)
    expect(importing()).toBe(false)
    // Another part opens and arrives here: the first tab's is still on its way.
    await exec(PART)
    t.show(1)
    expect(importing()).toBe(true)
    answer()
    await opening
    expect(importing()).toBe(false)
  })

  it("leaves an agent's batch still being gathered with its own tab", async () => {
    const t = await twoTabs()
    await exec(PART)
    await t.sessions[1].execute(FIXED, claude)
    await t.sessions[1].execute(force("100 N"), claude)
    t.show(2)
    await new Promise((r) => setTimeout(r, 120))
    const s = useSession.getState()
    expect(s.agentFocus).toBeNull()
    expect(s.agentWorking).toBe(false)
    expect(s.hiddenRows.size).toBe(0)
  })

  it("stops an agent's playback, its words and its timers when its tab is left", async () => {
    const t = await twoTabs()
    await exec(PART)
    void t.sessions[1].execute(FIXED, claude)
    void t.sessions[1].execute(force("100 N"), claude)
    void t.sessions[1].execute(force("200 N"), claude)
    await vi.waitFor(() => expect(useSession.getState().hiddenRows.size).toBeGreaterThan(0))
    t.show(2)
    const seen: unknown[] = []
    const stop = useSession.subscribe((s) => {
      if (s.agentFocus !== null || s.agentWorking || s.hiddenRows.size > 0) seen.push(s.agentFocus)
    })
    await new Promise((r) => setTimeout(r, 1000))
    stop()
    expect(seen).toEqual([])
  })

  it("keeps a run refused in one tab out of the other's Run area", async () => {
    const t = await twoTabs()
    const answer = hold(t.sessions[1])
    const run = exec({ cmd: "study.run" })
    expect(useSession.getState().run.state).toBe("running")
    t.show(2)
    expect(useSession.getState().run.state).toBe("idle")
    answer()
    expect((await run).ok).toBe(false)
    expect(useSession.getState().run.state).toBe("idle")
  })

  it("says a refusal from the tab left behind by its study's name, naming no command", async () => {
    const t = await twoTabs()
    const said = vi.spyOn(sonner, "error")
    vi.spyOn(t.sessions[1], "execute").mockResolvedValue({
      ok: false,
      error: {
        code: "CheckFailed",
        retry: "after-fix",
        message: "No load yet, so there is nothing to analyse.",
        fix: "Add one with load.add. Then run the study again.",
      },
    })
    const run = exec({ cmd: "study.run" })
    t.show(2)
    await run
    expect(said).toHaveBeenCalledExactlyOnceWith(
      "Study 1: No load yet, so there is nothing to analyse.",
      expect.objectContaining({ description: "Then run the study again." }),
    )
  })

  it("never shows the study left behind again when its reply comes late", async () => {
    const t = await twoTabs()
    const left = useSession.getState().session
    const real = t.sessions[1].snapshot.bind(t.sessions[1])
    const { pass, open } = gate()
    vi.spyOn(t.sessions[1], "snapshot").mockImplementation(async () => {
      await pass()
      return real()
    })
    void refresh()
    t.show(2)
    const seen: unknown[] = []
    const stop = useSession.subscribe((s) => seen.push(s.session))
    open()
    await vi.waitFor(() => expect(useSession.getState().session).not.toBeNull())
    stop()
    expect(seen).not.toContain(left)
  })

  it("leaves what was picked, previewed or being edited on the tab left behind", async () => {
    const t = await twoTabs()
    const ui = useUi.getState()
    ui.openEditor({ kind: "fixture", target: { new: "fixed" } })
    ui.showMeshQuality(true)
    ui.setHoverFace("f1" as never)
    ui.setOutline(["f1" as never])
    t.show(2)
    expect(useUi.getState()).toMatchObject({
      mode: { kind: "idle" },
      selection: [],
      preview: [],
      outline: [],
      hoverFace: null,
      meshQuality: false,
    })
  })
})

describe("attaching another client", () => {
  it("ends the last one's agent activity", async () => {
    const t = await twoTabs()
    await exec(PART)
    await t.sessions[1].execute(FIXED, claude)
    await vi.waitFor(() => expect(useSession.getState().agentWorking).toBe(true))
    attachClient(new MockSessionClient())
    expect(useSession.getState()).toMatchObject({ agentFocus: null, agentWorking: false })
  })
})
