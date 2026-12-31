import type { Author, SessionEvent, TabView, TabsView } from "@loadpath/contracts"
import { TabIdSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient } from "../src/client/session-client"
import { attachClient, refresh } from "../src/state/session-store"
import { tabShown } from "../src/state/tab-shown"
import { attachTabs } from "../src/state/tabs-store"

export const claude: Author = { kind: "agent", name: "Claude" }

const tab = (n: 1 | 2): TabView => ({
  id: Schema.decodeSync(TabIdSchema)(`tab-${n}`),
  title: `Study ${n}`,
  file: null,
  unsaved: false,
  state: "idle",
  holds: "nothing",
})
type N = 1 | 2
const showing = (n: N, open: readonly N[] = [1, 2]): TabsView => ({
  before: open.filter((o) => o < n).map(tab),
  shown: tab(n),
  after: open.filter((o) => o > n).map(tab),
  canReopen: false,
})

/** Two study tabs over two real sessions, behind one connection that follows the shown tab. */
export async function twoTabs() {
  const sessions = {
    1: new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }),
    2: new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }),
  }
  let shown: N = 1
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
    show: (n: N) => {
      shown = n
      pushTabs(showing(n))
    },
    /** Close every tab but `n`, which is shown. */
    keepOnly: (n: N) => {
      shown = n
      pushTabs(showing(n, [n]))
    },
  }
}
