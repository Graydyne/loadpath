import type { Author, SessionEvent, TabView, TabsView } from "@loadpath/contracts"
import { TabIdSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient } from "../src/client/session-client"
import { attachClient, exec, importingIn, refresh, useSession } from "../src/state/session-store"
import { tabShown } from "../src/state/tab-shown"
import { attachTabs, shownTab } from "../src/state/tabs-store"
import { useUi } from "../src/state/ui-store"

/*
 * Two study tabs over two real sessions, behind the app's one connection, which follows the shown
 * tab as the server routes it. What one tab was doing (a part opening, an agent's batch, its
 * timers, a refused run) must never show on the other.
 */

const claude: Author = { kind: "agent", name: "Claude" }

const tab = (n: 1 | 2): TabView => ({
  id: Schema.decodeSync(TabIdSchema)(`tab-${n}`),
  title: `Study ${n}`,
  file: null,
  unsaved: false,
  state: "idle",
  holds: "nothing",
})
const showing = (n: 1 | 2): TabsView => ({
  before: n === 2 ? [tab(1)] : [],
  shown: tab(n),
  after: n === 1 ? [tab(2)] : [],
  canReopen: false,
})

async function twoTabs() {
  const sessions = {
    1: new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }),
    2: new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }),
  }
  let shown: 1 | 2 = 1
  const listeners = new Set<(e: SessionEvent) => void>()
  for (const n of [1, 2] as const)
    sessions[n].subscribe((e) => {
      if (n === shown) for (const l of listeners) l(e)
    })
  const tabListeners = new Set<(view: TabsView) => void>()
  const pushTabs = (view: TabsView) => {
    for (const l of tabListeners) l(view)
  }
  const client: SessionClient = {
    capabilities: sessions[1].capabilities,
    projects: null,
    recovery: sessions[1].recovery,
    tabs: {
      view: () => Promise.resolve(showing(shown)),
      subscribe: (l) => {
        tabListeners.add(l)
        return () => tabListeners.delete(l)
      },
    },
    execute: (cmd, author) => sessions[shown].execute(cmd, author),
    snapshot: () => sessions[shown].snapshot(),
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    fetchBlob: (id, dtype, signal) => sessions[shown].fetchBlob(id, dtype, signal),
    onStatus: (l) => {
      l({ state: "connected", url: "ws://x/" })
      return () => undefined
    },
    reconnect: () => undefined,
    close: () => undefined,
  }
  attachClient(client)
  attachTabs(client, () => void tabShown())
  await refresh()
  pushTabs(showing(1))
  return {
    sessions,
    show: (n: 1 | 2) => {
      shown = n
      pushTabs(showing(n))
    },
  }
}

/** Make `session` answer its commands only once the returned function is called. */
const hold = (session: MockSessionClient): (() => void) => {
  const waiting = new Set<() => void>()
  const real = session.execute.bind(session)
  vi.spyOn(session, "execute").mockImplementation(async (cmd, by) => {
    await new Promise<void>((go) => waiting.add(go))
    return real(cmd, by)
  })
  return () => {
    for (const go of waiting) go()
  }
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
