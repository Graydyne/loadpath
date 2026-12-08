# VS Code editor tabs: what Loadpath takes for study tabs

Visual Studio Code (https://github.com/microsoft/vscode, MIT, commit `9a28ebe`, read 2026-12-07)
has the most used document tab system in developer tools. Loadpath's study tabs take its model
and behaviours, not its code: nothing below was copied, and `ATTRIBUTION.md` credits the
behaviour. SolidCraft's document tabs (`crates/ui-kit/src/app_bar.rs`,
`crates/ui-egui/src/documents.rs`, see [solidcraft.md](solidcraft.md)) set where the bar sits and
how agents may use it. VS Code paths are relative to its repository; Loadpath paths to this one.

## The model

| VS Code (file:line)                                                                                                                                                                                   | Loadpath                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An editor group keeps two lists: `editors` in tab order and `mru`, most recently used first (`src/vs/workbench/common/editor/editorGroupModel.ts:200`).                                               | `TabList` in `packages/session-core/src/tab-list.ts`: a zipper (`before`, `shown`, `after`) so exactly one tab is always shown, plus `used`, most recent first. |
| A new editor opens right of the active one (`workbench.editor.openPositioning`, `:245`); opening one already open only activates it.                                                                  | `tab.open` inserts right of the shown tab; a path already open in a tab shows that tab (`workspace.ts`).                                                        |
| Closing the active editor activates the most recently used one, not its neighbour (`focusRecentEditorAfterClose`, `doCloseEditor` at `:527-543`).                                                     | `close` in `tab-list.ts` shows `used[0]` after removal.                                                                                                         |
| Recently closed editors are a stack of at most 20 (`MAX_RECENTLY_CLOSED_EDITORS`, `src/vs/workbench/services/history/browser/historyService.ts:698`), reopened at their old index with ⇧⌘T.           | `MAX_CLOSED_TABS = 20`; a closed tab's study is parked to a temp file (`park.ts`) and `tab.reopen` restores it at its old index, unsaved changes included.      |
| An editor input is disposed only when no group still holds it (`canDispose`).                                                                                                                         | A tab owns its session outright: closing disposes it once its study is parked. One study is never open in two tabs, so there is no sharing to count.            |
| Closing a dirty editor asks Save, Don't Save or Cancel first and reveals the editor being asked about (`doHandleCloseConfirmation`, `src/vs/workbench/browser/parts/editor/editorGroupView.ts:1864`). | `tab.close` refuses `TabUnsaved` (and `Busy` while a run goes) unless `discard: true`; the app shows the tab and asks (`apps/web/src/state/tab-close.ts`).      |

Taken further than VS Code: tab state is typed at the boundary. `TabId` is a branded `tab-N`,
`TabsView` cannot have zero or two shown tabs, and a tab's state is one of `idle`, `running`,
`failed` (`packages/contracts/src/tabs.ts`).

## The tab bar

| VS Code (`src/vs/workbench/browser/parts/editor/multiEditorTabsControl.ts`)                   | Loadpath (`apps/web/src/components/shell/StudyTabs.tsx`)                                         |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| The dirty indicator replaces the close button and becomes × on hover.                         | The same: a dot in the close slot, × on hover or focus.                                          |
| Middle click (`auxclick`, button 1) closes a tab.                                             | The same.                                                                                        |
| `role="tablist"`, `role="tab"` with `aria-selected`; arrows, Home and End move between tabs.  | The same, plus Delete closes. One tab in the tab order (roving `tabIndex`).                      |
| The active tab is scrolled into view; a vertical wheel scrolls the strip sideways.            | The same.                                                                                        |
| Drop targets left and right of a tab while dragging (`DRAG_OVER_OPEN_TAB_THRESHOLD`, `:109`). | Dropping on a tab moves the dragged one to its place (`tab.move`); the target is outlined.       |
| `tabSizing` fit, shrink or fixed (`:383`).                                                    | One sizing: 6 to 12 rem, names truncate, the full name and file on hover.                        |
| Double-click on the empty strip opens a new untitled editor (`:446`).                         | Not taken: in the desktop title bar a double-click maximises the window, as SolidCraft keeps it. |

From SolidCraft: the bar sits in the title bar, a » list appears only when tabs are scrolled out
of the strip, a + opens a new tab, the hover says where the study is saved, and dragging a tab
never moves the window (tabs are `[tabindex]`, which `styles.css` exempts from the drag region).

## Keyboard

| VS Code                                  | Loadpath (desktop app; a browser keeps these chords for its own tabs) |
| ---------------------------------------- | --------------------------------------------------------------------- |
| ⌘N new untitled editor; ⌘W close editor  | ⌘T New tab, ⌘W Close tab (⇧⌘W now closes the window)                  |
| ⇧⌘T reopen closed editor                 | ⇧⌘T Reopen closed tab                                                 |
| ⌥⌘→ and ⌥⌘← next and previous editor     | The same                                                              |
| ⌃1 to ⌃9 (Alt elsewhere) editor at index | Not taken: ⌘1 to ⌘8 are the standard views, as in SolidWorks          |
| ⌃Tab most-recently-used quick pick       | Not taken: the shortcut matcher treats ⌃ and ⌘ as one modifier        |

## Not taken

- Split editor groups and moving tabs between groups: one study is shown at a time; a second
  window is out of scope.
- Preview (italic) tabs that the next open replaces: every study open is deliberate.
- Pinned and sticky tabs, tab decorations from extensions, wrapped multi-line tab rows.

## Agents

As SolidCraft does, agents use the same commands a person does (`tabs` MCP tool, bridged only,
and `tab.*` through `loadpath run`). An agent's connection stays on the tab it opened or switched
to, so a person switching tabs never redirects its work, and it is refused `TabUnsaved` rather
than ever closing unsaved work without `discard`. Tabs share the solver core pool and a mesh
memory pool, so an agent opening many tabs makes runs wait instead of overloading the machine
(`docs/ARCHITECTURE.md`, Study tabs).
