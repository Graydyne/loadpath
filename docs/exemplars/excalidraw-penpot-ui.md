# Excalidraw and Penpot: interaction patterns for Loadpath

Two open-source pro editors, read for the interaction patterns Loadpath should take rather than
reinvent: Excalidraw (MIT, `excalidraw/excalidraw` at `c22fb79`, 2026-12-07) and Penpot
(MPL-2.0, `penpot/penpot` at `d31e951`, 2026-12-07). Penpot is ClojureScript, so only its
patterns are taken; no code from either project is ported here, and any later per-file reuse of
Penpot code must keep its MPL notice. Paths below are relative to each repository's root.

This study does not repeat earlier ones. Scrubbable quantity fields, inline property rows, tooltip
timing, palette rows and kbd caps are in [desktop-ui-exemplars.md](desktop-ui-exemplars.md);
mode hints from one model are in [pascal.md](pascal.md) §2 (still unbuilt, so item 3 below adds
what Excalidraw does on top); the viewport context menu, Space to suppress and tangent selection
are in [prepomax-ux.md](prepomax-ux.md); undo round-trip property tests are in
[solidcraft.md](solidcraft.md).

Neither app was run locally. Every question was answered from the source and its tests, and
Penpot needs its backend and database to start. Library APIs named below (Base UI Checkbox
`indeterminate`, Base UI Toggle `pressed`, shadcn `Kbd`/`KbdGroup`, `vitest-browser-react`
`render`) were checked in Context7 against current docs.

## What Loadpath already does as well or better

- **Commands from one registry.** The command bar, ⌘K palette and shortcuts read
  `apps/web/src/lib/commands.tsx`. Excalidraw's help dialog is hand-written: 82 shortcut rows, 5
  of them read from its action registry (`packages/excalidraw/components/HelpDialog.tsx`), so it
  drifts.
- **Toolbar on narrow widths.** Excalidraw derives `phone | tablet | desktop` from the editor's
  size, not the window's (`packages/common/src/editorInterface.ts:1-30`, `:146-175`), and tablets
  get a compact panel of popovers. `CommandBar.tsx` already decides by the canvas container's
  width (`@[56rem]`), and the desktop window stops at 960px (`apps/desktop/src/window.ts:85`).
  Nothing to add.
- **Empty canvas.** Excalidraw's welcome screen points hand-drawn arrows at its menu, toolbar and
  help (`packages/excalidraw/components/welcome-screen/WelcomeScreen.Hints.tsx`). Loadpath's one
  button and one link (`components/empty/EmptyState.tsx`) teach the next step with less.
- **History you can see.** Penpot's history panel (`frontend/src/app/main/ui/workspace/sidebar/history.cljs`)
  lists entries by shape type. Loadpath's activity dock names the author, rolls back to any row
  and undoes an agent's burst in one step.
- **Context menus.** Excalidraw builds them from actions with a `predicate`
  (`packages/excalidraw/components/ContextMenu.tsx:21-45`); `common/menus.tsx` with `MenuEntry[]`
  and `isOffered` is the same model.
- **One undo step per scrub.** Penpot opens an undo transaction once a drag passes 3px and
  commits it on pointer-up (`frontend/src/app/main/ui/ds/controls/numeric_input.cljs:590-640`).
  `UnitInput` gets the same result by editing only the panel's draft.

## Changes for Loadpath, in priority order

### 1. Undo says what it will undo, whose change it was, and shows it

- **Excalidraw.** The selection is part of every history entry
  (`packages/history/src/delta.ts:138-183` merges `selectedElementIds` and `selectedGroupIds`), so
  undo selects what it changed and you see it. Undo also keeps going past entries that change
  nothing visible (`packages/history/src/history.ts:170-235`, the `containsVisibleChange`
  loop). Changes made by others are recorded with `CaptureUpdateAction.NEVER`
  (`packages/history/src/captureUpdate.ts`), so your ⌘Z never undoes a collaborator's work. A
  long `describe("multiplayer undo/redo")` block holds that rule
  (`packages/excalidraw/tests/history.test.tsx:2262`).
- **Loadpath today.** One shared timeline (`packages/study/src/timeline.ts`). ⌘Z undoes the newest
  change, whoever made it, under the fixed label "Undo" (`lib/commands.tsx:871-890`). Afterwards the
  activity feed says only "Undid a change" (`components/activity/ActivityDock.tsx:41`). With an
  agent working beside you, ⌘Z can quietly undo the agent's last step and leave no trace of what
  it was.
- **Change.**
  - Give Undo and Redo labels built from data: "Undo added force 500 N on top face", ending in
    "(Claude)" when another author made the change. Use them in the palette, the menus and the
    tooltip. The undo label comes from `snap.history.at(-1)` (`change` and `author` are already in
    `HistorySnapshotSchema`, `packages/contracts/src/snapshot.ts:121-131`). Redo needs a
    `redoNext: { change, author } | null` on the snapshot next to `canRedo`.
  - The activity row repeats the sentence: "Undid Claude's force 500 N on top face".
  - After undo or redo, select the affected tree row and preview its faces, as Excalidraw restores
    the selection. The row is the entry's `cmd` item id; for an undone add, it is the parent
    folder.
  - Leave per-author undo (Excalidraw's model) for later. On a snapshot timeline it needs per-item
    inverses. The labels above remove the surprise now at little cost.
- **Why it's better.** An agent and a person share one history, so a silent ⌘Z is the easiest
  way to lose work without noticing. Naming the change before and after makes undo safe to press.
- **Test.** A pure `undoLabel(history, me)` in `lib/` with one test per author kind and a test
  for empty history. Extend `test/activity-byline.test.ts` for the undo and redo sentences. A
  session test confirms that `history.undo` changes `redoNext` to the entry it removed.

### 2. A keyboard shortcuts sheet generated from the registry

- **Excalidraw.** `?` opens a help dialog (`packages/excalidraw/actions/actionMenu.tsx:34`) with
  Tools, View and Editor sections. One row can list alternatives joined by "or", and the rows
  include gestures like "Shift+Click" and "Space+Drag" (`components/HelpDialog.tsx:95-120`,
  `:353`, `:388`). Being hand-written is its flaw.
- **Penpot.** The shortcuts panel is built from the shortcut registry and searches by name _and_
  by keys ("ctrl z"). Sections with a match open on their own
  (`frontend/src/app/main/ui/workspace/sidebar/shortcuts.cljs:61-121`), and `?` toggles it
  (`frontend/src/app/main/data/workspace/shortcuts.cljs:638`).
- **Loadpath today.** No screen lists the keys. DESIGN.md requires ⌘K, ⌘Z, F, number keys,
  Shift/Alt scrub and Shift+F10, but you find them one tooltip at a time. Mouse navigation per CAD
  preset (`lib/navigation.ts`), Shift/⌘-click to add, click-cycle (`lib/click-cycle.ts`) and the
  tree keys (`components/tree/tree-keys.ts`) appear nowhere.
- **Change.**
  - Add a pure `lib/shortcut-sheet.ts` with sections from `COMMAND_SPECS` via `chordsOn(HERE)`.
    Add a typed `GESTURES` table for what isn't a command: mouse per `NavPresetId`, add to
    selection, select other, scrub modifiers, tree keys. `treeKey` and `scrubStep` read their keys
    from the same constants, so the sheet can't fall out of step with them.
  - Show the sheet in shadcn Dialog: a search input that matches labels and chord spellings, then
    plain heading sections (no eyebrows) of one-line rows, label left and `KbdGroup` right.
  - Open it with `?` and from the palette as "Keyboard shortcuts".
- **Why it's better.** Penpot's generated, searchable list with Excalidraw's gesture rows. Built
  from the registry, it stays current as commands are added, and it is the one place a SolidWorks
  user checks that middle-drag still rotates.
- **Test.** Extend `test/shortcut-table.test.ts`: every command with a chord appears exactly once
  for each `EVERYWHERE` platform/host, and searching "mod z" finds Undo. Add a gallery entry in
  both themes so `checkDesignRules` covers it.

### 3. One hint line for the mode and the gesture in progress

Pascal gave the model (`hintsFor(mode)`, [pascal.md](pascal.md) §2). The probing line is still a
one-off (`components/viewport/Viewport.tsx:480-484`). Excalidraw shows how to keep the line short
and true:

- **Excalidraw.**
  - `getHints` is one priority-ordered function, and the first match wins
    (`packages/excalidraw/components/HintViewer.tsx:42-300`). It covers what you are doing now:
    resizing says Shift keeps the angle, and holding Alt over stacked shapes says Alt+click
    cycles (`:120-180`). It returns at most two phrases, joined with a comma (`:328`), and
    nothing while a sidebar covers the canvas (`:61`).
  - The line ignores the pointer and can be turned off (`showHints`, `:311`).
  - `CursorHint.tsx:21-33` shows a short confirmation beside the cursor for 700ms when a key
    switches tool. It stays quiet for 30s after the last one so repeats don't nag.
- **Change.**
  - Build `lib/mode-hints.ts` as Pascal proposed, ordered first-match like `getHints`. Feed it the
    gesture in progress (scrubbing, dragging a section plane, a held Alt over stacked faces), and
    cap it at two phrases.
  - Show nothing when the right dock covers the middle of the canvas (`lib/panels.ts`
    `overlayRects` already knows).
  - When a single-letter shortcut changes mode (`p` probe, `x` section, `d`, `a`, `m`), show the
    mode's name by the cursor once, with Excalidraw's cooldown.
  - The line is one sentence on a readable ink rung, not grey subtext.
- **Why it's better.** The keys that matter right now, in one line. No line at all when nothing
  applies.
- **Test.** A unit test per mode and gesture that checks the phrase count is at most 2. Every key
  named comes from the `GESTURES` table in item 2, so a renamed key fails the build. Add a
  gallery entry for probing.

### 4. Select several tree items; edit what they share, show "Mixed" where they differ

- **Penpot.**
  - Shift selects a range and ⌘ toggles (`frontend/src/app/main/ui/workspace/sidebar/layer_item.cljs:319-338`).
  - The design panel merges the selection's attributes. Equal values stay; any conflict becomes
    `:multiple` (`workspace/sidebar/options/shapes/multiple.cljs:279-324`).
  - A field with `:multiple` is empty with the placeholder "Mixed", and scrubbing is off because
    there is no single value to move (`ds/controls/numeric_input.cljs:195-250`,
    `options/menus/measures.cljs:194-221`). Typing sets every item.
  - A mixed toggle turns on with its first click (`measures.cljs:409`).
- **Excalidraw** types it as `value: number | "Mixed"`
  (`packages/excalidraw/components/Stats/DragInput.tsx:60`, `MultiAngle.tsx:114`).
- **Loadpath today.** The tree selects one row (`components/tree/StudyTree.tsx:131`,
  `string | null`). Deleting or suppressing three loads takes three menus and three undo steps,
  and changing three forces to the same magnitude means opening each one.
- **Change.**
  - Tree selection becomes `{ ids: ReadonlySet<ItemId>, anchor: ItemId }`: Shift+click and
    Shift+arrow for a range, ⌘+click to toggle.
  - On a multi-selection the row menu offers Suppress or Unsuppress, and Delete, as one
    `study.apply` (one undo step, and agent parity for free).
  - Items of one kind (three forces) open one Properties panel. Each field is
    `Shared<T> = { kind: "same"; value: T } | { kind: "mixed" }`, made once by a pure
    `sharedFields(items)`.
  - A mixed quantity is empty with "Mixed" as its placeholder. Typing sets all, and scrubbing is
    off (Penpot's choice over Excalidraw's relative drag: adding the same newtons to 500 N and
    2 kN is rarely what an engineer means).
  - A mixed on/off uses Base UI Checkbox `indeterminate`.
  - The selection box shows faces only when every item has the same faces. Otherwise one plain
    line says each keeps its own faces.
- **Why it's better.** Bulk edits are one action and one undo step. `Shared<T>` makes "edit
  several" a type the compiler checks, not a guessed placeholder.
- **Test.** `test/tree-keyboard.test.ts` for range and toggle. Unit tests for `sharedFields`
  (same, mixed, different kinds). A session test that a three-item delete is one history entry.
  Gallery entries for a mixed panel.

### 5. Interaction tests that drive the real chrome, in `bun run check`

- **Excalidraw** renders the whole editor in each test and drives it the way a person does.
  `Keyboard.withModifierKeys`, `Keyboard.undo`, a `Pointer` class with `clickAt`/`rightClickAt`
  and `UI.clickTool` live in `packages/excalidraw/tests/helpers/ui.ts:69-153`, `:186-300` and
  `:453-700`. A `window.h` test hook exposes state. `history.test.tsx` alone is about 5,500 lines
  of "do this, undo, redo, check".
- **Loadpath today.** Logic tests run in Node, the `/states` gallery renders but never clicks, and
  `layout-check` clicks but sits outside `bun run check`. Nothing checks, for example, that F2
  renames, Escape restores the old name, and ⌘Z then names the rename.
- **Change.**
  - Add a browser test project (Vitest browser mode with `vitest-browser-react`'s `render` and
    locators) that mounts the workspace on `MockSessionClient`.
  - Add a small `test/ui/driver.ts` modelled on Excalidraw's helpers, with `keys.press(chord)`
    taking the same chord strings as `lib/shortcuts.ts`.
  - Cover items 1 to 4 and 6 to 8 first. The viewport stays with the WebGL-free picking tests
    proposed in [pascal.md](pascal.md) §5.
- **Why it's better.** Testing at the module boundary is the project rule, and the chrome is the
  boundary people use. Shared chord strings mean the test types what the user types.
- **Test.** The driver is the test. Run one deliberately broken binding once to confirm a test
  fails.

### 6. Arithmetic in quantity fields

- **Penpot.** Numeric fields accept `2+2` and `100/4` and resolve them on blur, falling back to
  the last valid value (`frontend/src/app/main/ui/ds/controls/numeric_input.mdx`,
  `numeric_input.cljs:47-60`). They select all on focus by default (`:218`).
- **Loadpath today.** A quantity is one number and a unit (`packages/contracts/src/units.ts:285-286`
  `QUANTITY_RE`). Engineers split totals all the time: 1200 N over four bolts, "2 kN + 300 N",
  "3 * 25.4 mm".
- **Change.**
  - Teach `parseQuantityField` a small recursive-descent grammar (`+ - * /`, parentheses), with
    each term carrying its unit. Never use `eval`.
  - Mixed units of one dimension add; "2 kN + 3 mm" is refused in plain words ("3 mm is a length;
    this needs a force").
  - The field shows "= 300 N" on the line where it already shows the internal-unit value. The
    command stores the result, so history reads "force 300 N".
  - Because the parser lives in contracts, the CLI and MCP accept the same text.
  - Select all on focus in `UnitInput`, as Penpot does.
- **Why it's better.** No mental arithmetic, and one parser for people and agents, at the
  boundary.
- **Test.** Contracts tests: expression equals the hand result, unit conversion inside sums,
  division by zero refused, wrong dimension refused with a fix. A property test that any plain
  quantity parses the same as before.

### 7. Rename like a list editor, and reveal the selected row

- **Penpot.**
  - Rename selects the whole name on start. Enter commits, Escape cancels, and Tab commits and
    starts renaming the next sibling (Shift+Tab the previous)
    (`frontend/src/app/main/ui/workspace/sidebar/layer_name.cljs:84-112`, `layer_item.cljs:447-462`).
  - A row selected from the canvas scrolls to the middle of the list: instantly if far, smoothly
    if near, and only for a single selection (`layer_item.cljs:464-485`).
- **Loadpath today.**
  - `RenameInput` in `components/tree/TreeRow.tsx` does not select the text.
  - Escape returns an empty name, so `""` doubles as "cancel": a stringly-typed state a caller
    can misread.
  - Nothing in the tree calls `scrollIntoView`, so a row an agent changes, or one picked from the
    viewport, can sit out of view in a long study.
- **Change.**
  - `onDone` takes `{ kind: "commit"; name } | { kind: "cancel" } | { kind: "next" | "prev"; name }`.
  - Select all on mount.
  - Tab and Shift+Tab move the rename along the visible rows that can be renamed (reuse
    `tree-keys.ts` order).
  - Reveal the selected or just-changed row with Penpot's near/far rule.
- **Why it's better.** Naming six loads becomes one pass, and the cancel case is a type, not an
  empty string.
- **Test.** `test/tree-row.test.ts` and `test/tree-keyboard.test.ts` for the three outcomes and
  Tab order; a browser test (item 5) that a viewport pick reveals its row.

### 8. Suppress as a row toggle that stays visible while it is on

- **Penpot.** The hide and lock toggles show on hover. A toggle that is away from its default
  (hidden, locked) stays visible all the time, so the state reads without hovering
  (`frontend/src/app/main/ui/workspace/sidebar/layer_item.cljs:180-205`, `layer_item.scss`
  `.element-actions.selected`).
- **Loadpath today.** Suppress is only in the row menu (`lib/tree-model.ts:311`), and a
  suppressed row is only dimmed (`opacity-45` in `TreeRow.tsx`). That is easy to miss on a busy
  tree.
- **Change.**
  - Add a shadcn Toggle (Base UI `pressed`, `onPressedChange`) at the row's end. It shows on
    hover or focus, and always while the item is suppressed, named "Unsuppress Force-1".
  - It takes the agent column's place only while shown, so rows at rest keep their two fixed
    columns.
  - It pairs with Space to suppress from [prepomax-ux.md](prepomax-ux.md) §6.
- **Why it's better.** One click instead of three, and a suppressed item says so with a shape as
  well as a dimmed colour.
- **Test.** `test/tree-row.test.ts`: a suppressed row exposes a pressed toggle with that name; a
  normal row's toggle is absent at rest. A gallery entry, so `stable-slot` holds the columns.

### 9. Recent commands at the top of the palette

- **Excalidraw** remembers the last 5 commands and shows the 3 that can run now; if none can, it
  shows the latest one disabled. It looks them up by id, so a label that flips ("Dark mode" and
  "Light mode") still matches
  (`packages/excalidraw/components/CommandPalette/CommandPalette.tsx:87-93`, `:732-760`).
- **Loadpath today.** `rankPalette` (`lib/palette-search.ts`) orders by match only. The empty
  palette lists every group, and the command you ran a minute ago is as far away as any.
- **Change.** Keep `recentCommands: CommandId[]` (5, persisted) in the UI store. For an empty
  query, `rankPalette` puts a "Recent" group first with the ones `isOffered` allows.
- **Why it's better.** FEA setup repeats a few verbs (add force, rerun, show stress), so the next
  one is a keypress away.
- **Test.** `test/palette-search.test.ts`: an empty query leads with recents in order, drops those
  not offered, and a typed query ignores them.

## What not to borrow

- **Excalidraw's hand-drawn look.** Excalifont and Virgil type, rough.js strokes, the welcome
  screen's sketched arrows (`WelcomeScreen.Hints.tsx`) and its playful copy. Loadpath is an
  instrument, and a sketchy line next to a stress result reads as an approximation.
- **Their colour.** Excalidraw's violet accent on every active tool, and Penpot's purple, mint
  and pink accents with success, warning and error backgrounds (`frontend/src/app/main/ui/ds/colors.scss`).
  Loadpath has one interaction accent, violet only for agents, and fail red as the only card
  accent; the contour is the colour on screen.
- **Grey hint text.** Excalidraw's hint is `--color-gray-40` at 0.75rem
  (`HintViewer.scss`). Loadpath's hint is a readable sentence held by `test/contrast.test.ts`.
- **Cards around every control group.** Excalidraw wraps each toolbar and panel in an `Island`
  (`components/Island.tsx`). Loadpath groups with space and hairlines.
- **Help dialog extras.** The header row of Docs, Blog, GitHub and YouTube links
  (`HelpDialog.tsx:21-59`) is marketing. A shortcuts sheet lists shortcuts.
- **Tool model.** Number keys pick drawing tools, plus a tool lock (`Q`). Loadpath's number keys
  are SolidWorks' standard views, and FEA setup has modes, not drawing tools.
- **Phone and tablet layouts.** Excalidraw's `mobile` and `compact` panel modes. Loadpath is a
  desktop app with a 960px minimum, and its command bar already collapses to icons by container
  width.
- **Penpot's drag-to-reorder layers** (`dnd-over-top`, `-bot`, `-center` in `layer_item.cljs`).
  The study tree's order is SolidWorks' fixed order. Dragging would invent a meaning (does order
  change the solve?) that FEA users don't expect.
- **Penpot's lock toggle.** It stops a shape from being moved on the canvas. Loadpath edits no
  geometry, so there is nothing to lock; Suppress is the only row state.
- **Letter icons instead of labels.** Penpot puts W, H, X and Y inside fields
  (`options/menus/measures.cljs`). FEA fields need words ("Element size", "Target safety
  factor"); the label column stays.
- **Design-token references in fields.** Penpot's `{` opens a token list inside a numeric field
  (`numeric_input.mdx`). Loadpath has no named study parameters. If parametric loads arrive,
  revisit it then, as part of the contracts grammar in item 6.
- **Penpot's history panel** (`sidebar/history.cljs`) lists entries by shape type with no author.
  The activity dock is already better; item 1 only improves its undo sentence.
- **Penpot's code.** MPL-2.0 permits reusing a file with its notice, but nothing here needs their
  code: every change above is a pattern on top of shadcn components Loadpath already has.
