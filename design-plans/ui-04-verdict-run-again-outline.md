# One filled Run: the verdict card's "Run again" becomes an outline button, and a design rule keeps it that way

Written against: 9958c2e (2026-12-07). Other agents were editing `apps/web` when this was written
(baseline-ui polish, layout shift, animations, an accessibility fix to the shared `ui/button.tsx`).
Line numbers below are as of that commit: re-open each file and find the code by the quoted text
before editing.

## Evidence chain

- Surface: the right dock's verdict card after a run whose results are out of date and the study can
  run (gallery entry `verdict-run`, state "stale-changed: study changed, ready"), with the floating
  command bar's Run control on screen at the same time.
- Problem: two filled Run buttons are visible at once. `apps/web/src/components/verdict/VerdictCard.tsx`
  (around lines 338-345) renders
  `<Button size="sm" className="shrink-0" disabled={blocked} onClick={() => void exec({ cmd: "study.run" })}>Run again</Button>`
  with no `variant`, so it takes the default variant, which `apps/web/src/components/ui/button.tsx`
  defines as the filled `bg-primary text-primary-foreground`. At the same time
  `apps/web/src/components/shell/RunControl.tsx` (around line 325) renders Run study with
  `variant={blocked ? "outline" : "default"}`, i.e. filled whenever the study can run, which is
  exactly when Run again is enabled.
- Design evidence: `docs/DESIGN.md`, Hard rules: "One filled primary action per view. The command
  bar's Run study is the filled one; any other Run is an outline or text button."
- Owner: `VerdictPanel` in `apps/web/src/components/verdict/VerdictCard.tsx`.
- Scope and affected surfaces: the verdict card's out-of-date row (both the live card and every
  `verdict-run` gallery entry that is stale and not running). The new design rule runs over every
  `/states` gallery entry.
- Uncertainty: none about the decision. The shared Button may have changed under the accessibility
  fix; the variant name `outline` must still exist.

## Design decision

Run again is an outline button. The command bar's Run study stays the only filled Run. The rule is
also made mechanical: a new `checkDesignRules` rule fails any gallery entry that shows a filled
button whose label starts with "Run" outside the Run control's slot, so no future panel can add a
second filled Run.

## Reuse

- `Button` `variant="outline"` from `apps/web/src/components/ui/button.tsx` (no new variant).
- Exemplar for an outline action in the same card: the "Show weakest spot" and "Report" buttons in
  `VerdictCard.tsx` (around lines 382-389), `variant="outline" size="sm"`.
- The Run control's slot marker `data-stable-slot="run-control"` (`RunControl.tsx`, around line 114,
  `const slot = { "data-stable-slot": "run-control" }`) identifies the one filled Run that is allowed.
- Rule machinery: `RuleId`, `RULE_TEXT`, `checkDesignRules` in `apps/web/src/gallery/design-rules.ts`,
  planted fixtures `Record<RuleId, …>` in `apps/web/src/gallery/areas/rules.tsx` (area `rules`).

No new primitive.

## Changes

1. Failing check first: `apps/web/src/gallery/design-rules.ts`
   - Change: add `"one-filled-run"` to the `RuleId` union and to `RULE_TEXT` with
     `` `${DESIGN} Hard rules, "One filled primary action per view": a filled Run outside the command bar's Run study; any other Run is an outline or text button` ``.
     In `checkDesignRules`, for every visible `[data-slot=button]` under `root` that is not inside
     `[data-stable-slot="run-control"]`: if its trimmed text starts with `Run` (word boundary:
     `/^Run\b/`) and its computed `background-color` equals the resolved `--primary` colour (read it
     the way the file already reads tokens, `readTokens`/`parseColor`; compare RGB, alpha > 0), call
     `add("one-filled-run", el, text)`. Do not match on class names: the computed colour is what the
     person sees, and it survives a Button refactor.
   - Preserve: every existing rule and its message.
   - Verify: `pnpm --filter @loadpath/web test:states -- --area verdict-run` now FAILS with
     `one-filled-run` on "stale-changed: study changed, ready" (and the other stale, not running
     entries). That is the failing test proving the bug. Record it before step 3.
2. `apps/web/src/gallery/areas/rules.tsx`
   - Change: add the planted fixture for `"one-filled-run"`: a default-variant shadcn `Button`
     labelled "Run again" (no run-control slot around it). The `Record<RuleId, …>` type will not
     compile without it.
   - Verify: `pnpm --filter @loadpath/web test:states -- --area rules` passes (no `planted-missed`).
     If `test/design-rules.test.ts` unit-tests pure helpers and you extracted one (e.g. "is this a
     Run label"), add a case there; do not add a test that only re-reads class strings.
3. `apps/web/src/components/verdict/VerdictCard.tsx`, the out-of-date row in `VerdictPanel`
   - Change: add `variant="outline"` to the Run again `Button`. Keep `size="sm"`, `className="shrink-0"`,
     `disabled={blocked}` and the `study.run` handler.
   - Preserve: the row's sentence, the button hidden while `running`, the label "Run again" (tests in
     `apps/web/test/verdict-live.test.ts` assert it).
   - Verify: `pnpm --filter @loadpath/web test:states -- --area verdict-run` passes; the stale ready
     entry shows Run again as an outline button in both themes.

## Scope

- Inherit: the live verdict card and every `verdict-run` gallery entry with stale results.
- Verify: every other gallery area, since the rule is global. Run the full `test:states`; if it
  flags another filled Run (none known at 9958c2e: `grep -rn "Run " apps/web/src/components` found
  only Run study and Run again), fix that button the same way (outline) and say so in the hand-off.
- Exclude: the PropertiesPanel's filled OK and other non-Run primaries (a separate, undecided
  question); Run study's own styling; the shared `ui/button.tsx` (another agent owns it now).

## Validation

- Product: change a solved study (e.g. edit a load) so the verdict says it is out of date; the
  command bar's Run study is the only filled button; Run again is an outline and still reruns.
- Interface: both themes; states ready, blocked (Run again disabled, still outline), and running
  (Run again hidden).
- System: the fix reuses `variant="outline"`; the rule uses the gallery's existing token reader and
  planted-fixture pattern, no parallel mechanism.
- Repository: `pnpm --filter @loadpath/web test:states -- --area verdict-run` and `-- --area rules`
  → pass; then `pnpm check` from the repo root → pass.

## Stop conditions

- Stop if `ui/button.tsx` no longer has an `outline` variant or its default is no longer filled
  (the accessibility fix may have changed it): report what changed instead of inventing a variant.
- Stop if the rule flags a filled Run that DESIGN.md arguably permits (e.g. inside a dialog that
  replaces the view): report it rather than widening the allow-list.
- Stop if the Run control no longer carries `data-stable-slot="run-control"`.

## Design documentation

- After acceptance and validation: add `one-filled-run` to the list of checks in
  `apps/web/COMPONENTS.md` "States gallery and design-rule checks" only if that section lists
  rules by name (at 9958c2e it describes `stable-slot` by name; follow that pattern with one line).
  No DESIGN.md change: the rule is already written there.
