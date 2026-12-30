import { describe, expect, it, vi } from "vitest"
import { type TabView, type TabsView, TabIdSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import type { ConnectionStatus, SessionClient, TabsClient } from "../src/client/session-client"
import { attachTabs, useTabs } from "../src/state/tabs-store"

/*
 * The app mirrors the session's tabs and re-reads the study when another tab is shown: the
 * connection then talks to that tab's session.
 */

const tab = (n: number): TabView => ({
  id: Schema.decodeSync(TabIdSchema)(`tab-${n}`),
  title: `Study ${n}`,
  file: null,
  unsaved: false,
  state: "idle",
  holds: "nothing",
})
const showing = (n: number, count: number): TabsView => ({
  before: Array.from({ length: n - 1 }, (_, i) => tab(i + 1)),
  shown: tab(n),
  after: Array.from({ length: count - n }, (_, i) => tab(n + i + 1)),
  canReopen: false,
})

const fakeClient = (first: TabsView) => {
  let push: ((view: TabsView) => void) | null = null
  let status: ((s: ConnectionStatus) => void) | null = null
  const tabs: TabsClient = {
    view: () => Promise.resolve(first),
    subscribe: (listener) => {
      push = listener
      return () => undefined
    },
  }
  const client = {
    tabs,
    onStatus: (listener: (s: ConnectionStatus) => void) => {
      status = listener
      return () => undefined
    },
  } as unknown as SessionClient
  return {
    client,
    push: (view: TabsView) => push?.(view),
    connect: () => status?.({ state: "connected", url: "ws://x/" }),
  }
}

describe("the tabs store", () => {
  it("reads the tabs on connecting and re-reads the study only when another tab is shown", async () => {
    const fake = fakeClient(showing(1, 1))
    const shown = vi.fn()
    const stop = attachTabs(fake.client, shown)
    fake.connect()
    await Promise.resolve()
    expect(useTabs.getState().view?.shown.id).toBe("tab-1")
    fake.push(showing(1, 2))
    expect(shown).not.toHaveBeenCalled()
    fake.push(showing(2, 2))
    expect(shown).toHaveBeenCalledTimes(1)
    stop()
    fake.push(showing(1, 2))
    expect(useTabs.getState().view?.shown.id).toBe("tab-2")
  })

  it("has no tabs for a session of one study", () => {
    attachTabs({ tabs: null } as unknown as SessionClient, () => undefined)
    expect(useTabs.getState().view).toBeNull()
  })
})
