# 005 — Give the study tree a real tree keyboard model (and split the component)

- **Status**: TODO
- **Commit**: unavailable (no commits; working tree of 2026-12-02)
- **Severity**: MEDIUM
- **Category**: Accessibility (with Maintainability: `react-doctor/no-giant-component` at `StudyTree.tsx:192`)
- **Estimated scope**: 1 file split into 3 (`StudyTree.tsx`, new `TreeRow.tsx`, new `useTreeKeyboard.ts`), ~150 lines moved, ~60 new

## Problem

`apps/web/src/components/tree/StudyTree.tsx` is one 340-line `StudyTree` plus a `Row` with all behaviour inline. Verified in Chrome (mock session, results shown):

1. **Every row is a tab stop.** `StudyTree.tsx:75` `tabIndex={0}` on every `role="treeitem"`. 13 tree items, so 13 Tab presses to get through the tree (52 tab stops on the page in total). WAI-ARIA tree pattern: one tab stop with roving focus.
2. **No hierarchy for assistive tech.** All rows are flat `<li>` siblings in one `<ul role="tree">` and indentation is only `paddingLeft` (`StudyTree.tsx:116`). No `aria-level`, `aria-setsize` or `aria-posinset`, so a screen reader hears 13 items at one level (`[role=treeitem]` → `aria-level` is `null`).
3. **Advertised shortcut that does nothing.** `StudyTree.tsx:223` `{ label: "Rename", shortcut: "f2", ... }` shows "F2" in the row menu, but `Row.onKeyDown` (lines 77-94) handles only Enter and the arrows. F2 does nothing.
4. **No Delete key** on fixture/load/mesh-control rows, though Delete is the SolidWorks convention and the row menu offers it. Undo exists (`history.undo`), so no confirmation is needed.
5. Arrow navigation queries DOM siblings (`parentElement?.nextElementSibling?.querySelector(...)`), which skips nothing today but breaks as soon as rows are wrapped.
6. Dimmed rows (`opacity-45`, line 120) also dim their own focus ring.

## Target

- `useTreeKeyboard(ids: readonly string[])` returns `{ activeId, setActiveId, onKeyDown(id) }`. It owns the roving index: the active row gets `tabIndex={0}`, the others `-1`. Keys: ArrowDown/ArrowUp move; Home/End jump; ArrowRight opens, or moves to the first child if open; ArrowLeft closes, or moves to the parent; Enter edits; F2 renames when the row has `onRename`; Delete/Backspace runs the row's delete entry when it has one.
- `TreeRow` (moved from `Row`) receives `level`, `posInSet`, `setSize`, `tabIndex`, `onKeyDown`, and renders `aria-level={level}` (1-based; `depth + 1`), `aria-setsize`, `aria-posinset`.
- `StudyTree` builds a flat `visibleRows` array (id, level, parentId, props) in render order, then maps it to `TreeRow`. That removes the long nested JSX and makes the order the keyboard model's source of truth.
- Focus ring on dimmed rows: put `opacity-45` on the icon and label spans instead of the whole row, so the `focus-visible` inset ring stays at full strength.

## Repo conventions to follow

- Menus stay on `MenuEntry[]` from `common/menus.tsx` (`ActionMenu`, `RowContextMenu`).
- Exemplar of a small extracted hook with an explicit typed interface: `components/shell/useShortcuts.ts`.
- Keep every study change going through `exec(...)` (DESIGN.md hard rule).

## Steps

1. Create `apps/web/src/components/tree/useTreeKeyboard.ts`. Input: `rows: readonly { id: string; parentId: string | null; open?: boolean; onToggle?: () => void; onEdit?: () => void; onRename?: () => void; onDelete?: () => void }[]`. It keeps `activeId` in `useState`, falls back to the first row if the active id disappears, and focuses the new active row through a `Map<string, HTMLElement>` ref registry (`register(id) => (el) => ...`). No DOM sibling queries.
2. Create `apps/web/src/components/tree/TreeRow.tsx` from `Row` (lines 67-180). Replace `tabIndex={0}` with the prop, replace the inline `onKeyDown` with the hook's, add the ARIA attributes, and move `opacity-45` as described.
3. In `StudyTree.tsx`, build `visibleRows` in the same order the JSX renders today (study → part → names → connections → fixtures → supports → loads folder → loads → mesh → refinements → options → results → plots). Pass `onRename: () => setRenaming(id)` and `onDelete: () => void exec({ cmd: "item.remove", id })` for support/load/refine rows only.
4. Keep `RowContextMenu`/`ActionMenu` wiring and the inline rename `Input` unchanged.
5. `itemMenu`'s Delete entry: add `shortcut: "delete"` so the menu shows the key that now works. Check that `lib/shortcuts.ts` `shortcutLabel` renders `delete`. If it doesn't, add the mapping (⌫ on macOS, Del elsewhere).

## Boundaries

- No visual change apart from the full-strength focus ring on dimmed rows.
- Do not add a tree library.
- STOP if the tree has gained nested `role="group"` markup since this plan was written. Then `aria-level` is implicit, and the plan reduces to items 1, 3, 4 and 6.

## Verification

- **Mechanical**: `npx react-doctor@latest --scope changed` no longer reports `no-giant-component` for `StudyTree`, and the score does not drop. `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test`.
- **Behavior check** (`/?mock=1`, sample part, add a fixture and a load, run):
  1. Tab into the tree: one stop. Tab again leaves the tree.
  2. ArrowDown/Up walk all visible rows. Home/End jump. ArrowLeft on "Fixed-1" moves to "Fixtures", and ArrowLeft again collapses it.
  3. On "Fixed-1": F2 opens inline rename; Enter commits; Escape cancels. Delete removes it, and ⌘Z brings it back.
  4. Enter on "Mesh" opens the Mesh PropertyManager.
  5. In VoiceOver (or the Chrome accessibility tree), "Fixed-1" reports level 3.
  6. Focus "Connections" (dimmed): the focus ring is full-strength blue.
- **Done when**: all six checks pass.
