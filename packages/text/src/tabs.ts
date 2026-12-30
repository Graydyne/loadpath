import { type TabView, type TabsView, tabsInOrder } from "@loadpath/contracts"

/*
 * The study tabs in words, for agents and terminals: one line per tab, the shown one first said.
 */

const tabLine = (tab: TabView, shown: boolean): string => {
  const notes = [
    shown ? "shown" : null,
    tab.holds === "script" ? "from a command an agent ran" : null,
    tab.unsaved ? "unsaved changes" : null,
    tab.state === "idle" ? null : tab.state === "running" ? "running" : "last run failed",
  ].filter((n) => n !== null)
  return `${tab.id} ${tab.title}${notes.length === 0 ? "" : ` (${notes.join(", ")})`}`
}

/** "Tabs: tab-1 Bracket (shown, unsaved changes); tab-2 Hook." and whether one can be reopened. */
export const formatTabs = (view: TabsView): string =>
  `Tabs: ${tabsInOrder(view)
    .map((t) => tabLine(t, t.id === view.shown.id))
    .join("; ")}.${view.canReopen ? " A closed tab can be reopened." : ""}`
