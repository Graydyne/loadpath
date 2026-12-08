# "Report" says what it does: the report action is "Open report" everywhere it appears

Written against: 9958c2e (2026-12-07). Other agents were editing `apps/web` when this was written
(baseline-ui polish, layout shift, animations, a Button accessibility fix). Line numbers below are as
of that commit: re-open each file and find the code by the quoted text before editing.

## Evidence chain

- Surface: the verdict card's action row in the right dock after a run; the title bar's File menu;
  the ⌘K command palette.
- Problem: the action that opens the report page is labelled "Report", a noun with no verb.
  - `apps/web/src/lib/commands.tsx` (around lines 767-776): command `id: "report.open"`,
    `label: "Report"`, `group: "Report"`, `run: (c) => c.app.navigate("/report")`.
  - That label reaches the File menu (`apps/web/src/components/shell/TitleBar.tsx`, `FILE_MENU`,
    around line 259), where its siblings are "Open STEP", "Save study", "Copy study…" and
    "Export report", and the ⌘K palette.
  - `apps/web/src/components/verdict/VerdictCard.tsx` (around lines 387-389) hard-codes the same word
    on its own button: `<Button variant="outline" size="sm" onClick={() => runCommand("report.open")}>Report</Button>`,
    so the card and the command can drift apart.
- Design evidence: `docs/DESIGN.md`, Outside references, Copy: "every action names a verb and its
  object ("Run study", "Export report", not "Go")".
- Owner: the `report.open` entry in `apps/web/src/lib/commands.tsx` (one label for every surface).
- Scope and affected surfaces: File menu, ⌘K palette, verdict card button, and the layout-check
  script that clicks the button by name.
- Uncertainty: none. The menu group heading "Report" is a SolidWorks tab name (DESIGN.md: "the tab
  names survive as its menus") and stays.

## Design decision

The command's label becomes "Open report", and the verdict card's button renders the command's own
label instead of a literal, so one string owns the action's name on every surface. The group
heading `group: "Report"` and the palette's tab name `report: "Report"`
(`apps/web/src/lib/palette-search.ts`, around line 17) are headings, not actions, and stay "Report".

## Reuse

- `commandById` from `apps/web/src/lib/commands.tsx` (already used by tests such as
  `apps/web/test/fillet-capability.test.ts`) to read the label.
- Exemplar wording: the sibling command `report.export`, `label: "Export report"`.

No new primitive.

## Changes

1. Failing test first: add a case to an existing commands or verdict test (e.g.
   `apps/web/test/verdict-live.test.ts`, which already server-renders the card)
   - Change: assert the rendered verdict card contains a button whose text is "Open report", and that
     `commandById("report.open").label === "Open report"`.
   - Verify: FAILS at 9958c2e ("Report").
2. `apps/web/src/lib/commands.tsx`, the `report.open` entry
   - Change: `label: "Report"` → `label: "Open report"`.
   - Preserve: `id`, `tab`, `group: "Report"`, `icon`, `tooltip`, `disabledReason`, `run`.
   - Verify: the File menu reads "Open report" directly above "Export report"; ⌘K finds it by
     "open report" and still by "report".
3. `apps/web/src/components/verdict/VerdictCard.tsx`, the action row in `VerdictPanel`
   - Change: render the label from the command, e.g. `{commandById("report.open").label}` (import
     `commandById` from `@/lib/commands` or the path the file uses for lib imports), instead of the
     literal "Report".
   - Preserve: `variant="outline" size="sm"`, `runCommand("report.open")`, the button's place after
     Show weakest spot and the suggested fix.
   - Verify: the test from step 1 passes.
4. `apps/web/scripts/layout-check/actions.ts` (around lines 397 and 401)
   - Change: `role("button", "Report", verdict)` → `role("button", "Open report", verdict)` in both
     places.
   - Verify: `grep -rn '"Report"' apps/web/scripts apps/web/test` shows no remaining button lookup
     by the old name.

## Scope

- Inherit: File menu, ⌘K palette, verdict card.
- Verify: the `verdict-run` gallery entries still fit the 336px dock with the longer label (the
  action row is `flex-wrap`, so at worst the button moves to its own line; report it if it does in
  the default "fails" state); agent-parity (`apps/web/test/agent-parity.test.ts`) still passes.
- Exclude: the `group: "Report"` menu heading, the palette tab name, the report page's own toolbar,
  and other verb-less command labels seen in the File menu at 9958c2e ("Sample L-bracket",
  "Keyboard shortcuts"). Those weren't part of this finding. Raise them as a separate decision; they
  are not part of this plan.

## Validation

- Product: after a run, click "Open report" on the verdict card: the report page opens; File menu
  → "Open report" does the same; ⌘K "open report" runs it.
- Interface: both themes; verdict states pass, fail, out of date (three or four buttons in the row).
- System: the card no longer has its own copy of the label.
- Repository: `pnpm --filter @loadpath/web test -- verdict-live` → pass;
  `pnpm --filter @loadpath/web test:states -- --area verdict-run` → pass; then `pnpm check` from
  the repo root → pass. `layout-check` is not part of `pnpm check`; run it only if a dev server is
  already yours (see `apps/web/scripts/layout-check/README.md`).

## Stop conditions

- Stop if `commandById` is not available to components (only to tests) or its label is not a plain
  string; then keep the literal "Open report" in the card and report why.
- Stop if `report.open` has been split or renamed since 9958c2e.

## Design documentation

- None. DESIGN.md already states the copy rule.
