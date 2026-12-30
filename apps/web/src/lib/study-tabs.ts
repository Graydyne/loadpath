import { type TabView, type TabsView, tabsInOrder } from "@loadpath/contracts"
import type { ExecError } from "../protocol/rpc"

/*
 * The study tabs as the title bar shows them (components/shell/StudyTabs.tsx). Opening, showing
 * and closing are the tab.* commands, as an agent sends them; this only words and orders them.
 * The model follows VS Code's editor tabs (docs/exemplars/vscode-tabs.md).
 */

/** The tab `step` places from the shown one, wrapping at the ends; null with one tab. */
export const tabBeside = (view: TabsView, step: 1 | -1): TabView | null => {
  const all = tabsInOrder(view)
  if (all.length < 2) return null
  return all[(view.before.length + step + all.length) % all.length] ?? null
}

/**
 * A tab with nothing in it (never saved, unchanged, idle): where the lobby shows. ⌘⇧O goes to the
 * first one there is rather than opening another.
 */
export const lobbyTab = (view: TabsView): TabView | null =>
  [view.shown, ...tabsInOrder(view)].find((t) => t.holds === "nothing") ?? null

/** A tab as the strip names it: one with nothing in it shows the lobby, so it says Projects. */
export const tabShown = (tab: TabView): TabView =>
  tab.holds === "nothing" ? { ...tab, title: "Projects" } : tab

/** What a tab says beside its name: a run going or failed, never an idle tab. */
export const tabNote = (tab: TabView): string | null =>
  tab.state === "running" ? "Running" : tab.state === "failed" ? "Run failed" : null

/**
 * What a screen reader calls the tab: its name and state ("l-bracket, unsaved"). Set as the tab's
 * own label, so the close button inside it is not read as part of its name.
 */
export const tabName = (tab: TabView): string =>
  [
    tab.title,
    ...(tab.unsaved ? ["unsaved"] : []),
    ...(tab.state === "running" ? ["running"] : tab.state === "failed" ? ["run failed"] : []),
  ].join(", ")

/** The hover text: where the study is saved, then anything else worth knowing. */
export const tabHover = (tab: TabView): string => {
  if (tab.holds === "nothing") return "Your projects, and new ones to start"
  const where =
    tab.holds === "script" && tab.file === null
      ? "From a command an agent ran. Change it to keep it"
      : tab.file === null
        ? "Not saved yet"
        : `Saved in ${tab.file}${tab.unsaved ? ", with unsaved changes" : ""}`
  const note = tabNote(tab)
  return note === null ? where : `${where}. ${note}`
}

export interface CloseQuestion {
  /** Unsaved: Save, Don't save or Cancel. Running: Stop and close or Cancel. */
  readonly kind: "unsaved" | "running"
  readonly title: string
  readonly detail: string
}

/** The refusals of tab.close an answer changes, and what to ask for each. */
const CLOSE_QUESTIONS: Partial<Record<ExecError["code"], (tab: TabView) => CloseQuestion>> = {
  TabUnsaved: (tab) => ({
    kind: "unsaved",
    title: `Save changes to ${tab.title} before closing it?`,
    detail: "If you don't save, Reopen closed tab brings the changes back until Loadpath quits.",
  }),
  Busy: (tab) => ({
    kind: "running",
    title: `Stop the run in ${tab.title} and close it?`,
    detail: "The run is cancelled before the tab closes.",
  }),
}

/** What to ask when tab.close is refused, or null for a refusal no answer changes. */
export const closeQuestion = (code: ExecError["code"], tab: TabView): CloseQuestion | null =>
  CLOSE_QUESTIONS[code]?.(tab) ?? null
