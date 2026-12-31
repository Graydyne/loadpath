import type { TabId, TabsView } from "@loadpath/contracts"
import { create } from "zustand"
import type { SessionClient } from "../client/session-client"

/*
 * The study tabs the attached client's session has (null when it has none: the in-browser demo).
 * Only the session changes them, through the tab.* commands; this mirrors its `tabs`
 * notifications. When another tab is shown, the app's connection now talks to that tab's session
 * and `onShown` re-reads its snapshot.
 */

interface TabsState {
  readonly view: TabsView | null
}

export const useTabs = create<TabsState>(() => ({ view: null }))

/** The shown tab, or null in a session without tabs. */
export const shownTab = (): TabId | null => useTabs.getState().view?.shown.id ?? null
/** The shown tab's title, or null in a session without tabs. */
export const shownTitle = (): string | null => useTabs.getState().view?.shown.title ?? null

/** Follow `client`'s tabs; returns a function that stops following them. */
export function attachTabs(client: SessionClient, onShown: () => void): () => void {
  const tabs = client.tabs
  useTabs.setState({ view: null })
  if (tabs === null) return () => undefined
  let live = true
  const apply = (view: TabsView | null) => {
    if (!live || view === null) return
    const before = useTabs.getState().view
    useTabs.setState({ view })
    if (before !== null && before.shown.id !== view.shown.id) onShown()
  }
  const stopTabs = tabs.subscribe(apply)
  // On every (re)connection: the tabs may have changed while the socket was down.
  const stopStatus = client.onStatus((status) => {
    if (status.state === "connected") void tabs.view().then(apply)
  })
  return () => {
    live = false
    stopTabs()
    stopStatus()
  }
}
