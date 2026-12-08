# Study tree hover text says each thing once: the row's tooltip comes from one field

Written against: 9958c2e (2026-12-07). Other agents were editing `apps/web` when this was written
(baseline-ui polish, layout shift, animations, a Button accessibility fix). Line numbers below are as
of that commit: re-open each file and find the code by the quoted text before editing.

## Evidence chain

- Surface: the floating study tree (`apps/web/src/components/tree/StudyTree.tsx`), the native hover
  tooltip (`title`) on each row.
- Problem: the part row and the result rows repeat a phrase in their hover text, e.g.
  "l-bracket.step (Aluminum 6061-T6) (Aluminum 6061-T6)" and "Stress1 (von Mises) (von Mises)".
  - `apps/web/src/components/tree/TreeRow.tsx` (around line 83) builds the tooltip from two fields:
    `title={p.summary ? `${p.name ?? ""} (${p.summary})` : p.name}`.
  - `StudyTree.tsx` `looks()` (around lines 56-63), part: `name: `${n.file} (${material}${…params})``
    already ends with the material, and `summary: material` appends it again.
  - `looks()` (around lines 92-100), result: `name: plotName(n.plot)` is `` `${name} (${note})` ``
    (`packages/viewport/src/fields.ts`, `plotName`, around line 190), and `summary: note` appends
    the note again.
  - `summary` is read nowhere else (`grep -rn summary apps/web/src/components/tree`): it exists only
    to build this tooltip.
- Design evidence: `docs/DESIGN.md`, Information density: "Every element must earn its place: if it
  repeats something visible elsewhere, cut it", and "secondary text (face counts, values) on hover
  or selection, not on every row".
- Owner: `looks()` in `StudyTree.tsx` (what each row says) and `TreeRowSpec` in `TreeRow.tsx` (the
  row's data contract).
- Scope and affected surfaces: every study tree row's hover text; the tree in `CompareView` uses the
  same `StudyTree`.
- Uncertainty: none.

## Design decision

A row's hover text is one string, decided once where the row is described. `TreeRowSpec` replaces
the two fields `name` and `summary` with one `title: string` (the full hover text). `looks()` builds
it per kind, and `TreeRow` renders `title={p.title}` without composing anything. The part row's
title is its SolidWorks-style name with the material once; a result row's title is `plotName` once;
rows whose detail is separate (named sets, folders, items) get `name (detail)` from one small helper.
With only one field there is nothing left to concatenate twice, so this class of repetition cannot
come back through the row.

## Reuse

- `plotName` from `@loadpath/viewport` (`packages/viewport/src/fields.ts`) for result rows.
- The existing part name format in `looks()` (`` `${n.file} (${material}${n.params ? `; ${n.params}` : ""})` ``).
- Test harness exemplars: `apps/web/test/tree-row.test.ts` (`renderToStaticMarkup` of `TreeRow`
  inside `TooltipProvider`) and `apps/web/test/fillet-capability.test.ts` (seeds `useSession` /
  `useUi`, copies state into `getInitialState()`, then server-renders a store-wired component;
  `snapshotFixture`, `summaryFixture` from `apps/web/src/gallery/fixtures.ts`).

No new primitive.

## Changes

1. Failing test first: new `apps/web/test/study-tree-titles.test.ts`
   - Change: server-render `<StudyTree />` (inside `TooltipProvider`) for a solved study with a
     material (seed the stores the way `fillet-capability.test.ts` does, from `snapshotFixture` with
     results). Collect every `title="…"` attribute in the markup and assert none contains the same
     parenthesised phrase twice (e.g. `/\(([^()]+)\)[^]*\(\1\)/`), and that the part row's title
     contains the material name exactly once and a result row's title equals `plotName("vonMises")`.
     If `StudyTree` needs a client effect to show rows, render the rows through the smallest exported
     unit that still goes through `looks()`; do not export `looks` only for the test.
   - Verify: the test FAILS at 9958c2e with the doubled material and doubled "von Mises".
2. `apps/web/src/components/tree/TreeRow.tsx`
   - Change: in `TreeRowSpec`, replace `name?: string` and `summary?: string | null` with one
     `readonly title: string` ("The row's hover text: its full name and, where it helps, one detail,
     each said once."). Render `title={p.title}`. Keep `RenameInput` reading `p.label` as today.
   - Preserve: one 28px line, truncating label, status and agent columns, the menu trigger.
   - Verify: `pnpm --filter @loadpath/web typecheck` lists every call site that still passes
     `name`/`summary`; fix each in step 3.
3. `apps/web/src/components/tree/StudyTree.tsx`, `looks()` and its caller
   - Change: return `title` instead of `name`/`summary`:
     - study: `` `${n.name} (-Default-)` ``
     - part: `` `${n.file} (${material}${n.params ? `; ${n.params}` : ""})` `` (material once)
     - namedSet, folder, item: `withDetail(label, n.summary)` where
       `const withDetail = (name: string, detail: string | null | undefined) => detail ? `${name} (${detail})` : name`
       (a local helper in `StudyTree.tsx`)
     - result: `plotName(n.plot)` (note once)
       Update the `Pick<TreeRowSpec, …>` return type accordingly.
   - Preserve: labels, icons, warnings, authors; the `summary` fields on `TreeNode` in
     `apps/web/src/lib/tree-model.ts` (they still feed `withDetail`).
   - Verify: the new test passes.
4. `apps/web/test/tree-row.test.ts` and any gallery entry passing `name`/`summary` to `TreeRow`
   (`grep -rn "summary:" apps/web/src/gallery/areas/tree-inspector.tsx`)
   - Change: pass `title` instead. The test "puts the summary in the row's title, never beside the
     name" (around lines 42-45) becomes: given `title: "Stress1 (von Mises)"` and `label: "Stress1"`,
     the markup has `title="Stress1 (von Mises)"` and "von Mises" appears nowhere else. The 28px test
     (around line 33) passes `title: LONG`.
   - Verify: `pnpm --filter @loadpath/web test -- tree-row study-tree-titles` passes.

## Scope

- Inherit: every study tree row (study, part, named sets, folders, items, results) in the workspace
  and in the compare view.
- Verify: `StudyTree` gallery entries (`empty`, `full`, `warning`, `suppressed`, the `TreeRow` busy
  entries) render unchanged apart from the tooltip text.
- Exclude: visible row labels, the report's setup table, viewport `HoverLabel`, and the
  "(-Default-)" study suffix (a SolidWorks convention, kept).

## Validation

- Product: hover the part row: "l-bracket.step (Aluminum 6061-T6)"; hover Stress1: "Stress1 (von
  Mises)"; hover a fixture or folder with a summary: "Fixed-1 (2 faces)" style, unchanged.
- Interface: part with and without material ("No material"), part with parameters, every result
  plot (stress, element stress, displacement, factor of safety), long names that truncate.
- System: one field carries the hover text; no other component composes it.
- Repository: `pnpm --filter @loadpath/web test -- tree-row study-tree-titles` → pass;
  `pnpm --filter @loadpath/web test:states -- --area tree-inspector` → pass; then `pnpm check` from
  the repo root → pass.

## Stop conditions

- Stop if `summary` has gained a second consumer (e.g. visible secondary text on the selected row,
  which DESIGN.md allows): then keep the detail as its own field for that consumer and still give the
  tooltip one `title`; report the change.
- Stop if `plotName` no longer includes the note, or the part's name format no longer carries the
  material: re-derive the expected titles from the current code before editing.

## Design documentation

- None. DESIGN.md already states the rule; COMPONENTS.md's `tree/` row needs no change.
