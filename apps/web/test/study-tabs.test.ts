import { describe, expect, it } from "vitest"
import { type TabId, type TabView, type TabsView, TabIdSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import {
  closeQuestion,
  lobbyTab,
  tabBeside,
  tabHover,
  tabNote,
  tabShown,
} from "../src/lib/study-tabs"

/*
 * The study tabs as the title bar shows them: what each says beside its name and on hover, which
 * tab the next and previous commands show, and what closing one asks first.
 */

const id = (n: number): TabId => Schema.decodeSync(TabIdSchema)(`tab-${n}`)
const tab = (n: number, over: Partial<TabView> = {}): TabView => ({
  id: id(n),
  title: `Study ${n}`,
  file: null,
  unsaved: false,
  state: "idle",
  holds: "study",
  ...over,
})
const tabs = (shown: number, count: number): TabsView => ({
  before: Array.from({ length: shown - 1 }, (_, i) => tab(i + 1)),
  shown: tab(shown),
  after: Array.from({ length: count - shown }, (_, i) => tab(shown + i + 1)),
  canReopen: false,
})

describe("study tabs", () => {
  it("step to the next and previous tab, wrapping at the ends", () => {
    expect(tabBeside(tabs(1, 3), 1)?.id).toBe(id(2))
    expect(tabBeside(tabs(3, 3), 1)?.id).toBe(id(1))
    expect(tabBeside(tabs(1, 3), -1)?.id).toBe(id(3))
    expect(tabBeside(tabs(1, 1), 1)).toBeNull()
  })

  it("say a run going or failed in words beside the name, and nothing when idle", () => {
    expect(tabNote(tab(1))).toBeNull()
    expect(tabNote(tab(1, { state: "running" }))).toBe("Running")
    expect(tabNote(tab(1, { state: "failed" }))).toBe("Run failed")
  })

  it("say on hover where the study is saved, or that it is not yet", () => {
    expect(tabHover(tab(1, { file: "/work/bracket.loadpath.json" }))).toBe(
      "Saved in /work/bracket.loadpath.json",
    )
    expect(tabHover(tab(1, { unsaved: true }))).toBe("Not saved yet")
    expect(
      tabHover(tab(1, { file: "/work/bracket.loadpath.json", unsaved: true, state: "running" })),
    ).toBe("Saved in /work/bracket.loadpath.json, with unsaved changes. Running")
  })

  // A finished `loadpath run` read as the lobby: a tab with no file and nothing unsaved was taken
  // for an empty one. The tab says what it holds now.
  it("keep a script's tab its own name, and never take it for the projects list", () => {
    const script = tab(2, { title: "variant", holds: "script" })
    const empty = tab(3, { holds: "nothing" })
    expect(tabShown(script).title).toBe("variant")
    expect(tabHover(script)).toBe("From a command an agent ran. Change it to keep it")
    expect(tabShown(empty).title).toBe("Projects")
    expect(lobbyTab({ before: [tab(1)], shown: script, after: [empty], canReopen: false })).toBe(
      empty,
    )
  })

  it("ask before closing a tab with unsaved changes or a run going, naming the study", () => {
    expect(closeQuestion("TabUnsaved", tab(2, { title: "Bracket" }))).toEqual({
      kind: "unsaved",
      title: "Save changes to Bracket before closing it?",
      detail: "If you don't save, Reopen closed tab brings the changes back until Loadpath quits.",
    })
    expect(closeQuestion("Busy", tab(2, { title: "Bracket" }))?.kind).toBe("running")
    expect(closeQuestion("TabNotFound", tab(2))).toBeNull()
  })
})
