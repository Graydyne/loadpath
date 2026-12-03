# Bring text and filled-control colour pairs to WCAG AA in both themes

Written against: unavailable (no commits; working tree of 2026-12-02)
Covers `interface-review.md` findings H1, H2 and H3. All three are fixed in one token file.

## Evidence chain

Contrast was computed from the declared token pairs (WCAG relative luminance) and checked against the rendered UI in both themes.

| Pair (token on surface)                         | Theme | Measured | Required      | Where it renders                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ----- | -------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--text-faint` `#6a707b` on `--panel` `#121316` | dark  | 3.73:1   | 4.5:1 (1.4.3) | 37 `text-faint` uses in `src/components`: tree counts ("2 items"), activity timestamps and counts, ribbon group captions ("Geometry", "Setup"), PropertyManager `okReason` ("Pick at least one face."), SetupGuide footer ("Ready. Results come with a quality check."), "· optional", verdict figure notes ("target 2.0", "no limit set"), selection-box count ("nothing picked"), report history times |
| `--text-faint` `#8a94a3` on `--panel` `#fafbfc` | light | 2.96:1   | 4.5:1         | same                                                                                                                                                                                                                                                                                                                                                                                                     |
| `--text-faint` on `--raised` `#ffffff`          | light | 3.07:1   | 4.5:1         | popovers, cards                                                                                                                                                                                                                                                                                                                                                                                          |
| `--on-brand` `#ffffff` on `--brand` `#4c8dff`   | dark  | 3.20:1   | 4.5:1         | every filled primary button: Run, OK, Choose, Add, "Add a fillet in SolidCraft", Run study                                                                                                                                                                                                                                                                                                               |
| `--on-brand` on `--brand` `#2678da`             | light | 4.39:1   | 4.5:1         | same                                                                                                                                                                                                                                                                                                                                                                                                     |
| `text-white` on `--agent` `#a78bfa`             | dark  | 2.72:1   | 4.5:1         | agent name tag on the viewport cursor (`viewport/AgentCursor.tsx:68`, 11px)                                                                                                                                                                                                                                                                                                                              |
| `--warn` `#c3800f` on `--panel` `#fafbfc`       | light | 3.16:1   | 4.5:1         | "(-no material-)" in the tree, "3 problems"/"Setup changed" pill, "Fixed Hinge needs cylindrical faces…" (`FixturePM`), legend "Out of date", warning text in alerts                                                                                                                                                                                                                                     |
| `--warn` on `--warn-soft` (≈`#f8eedc`)          | light | 2.85:1   | 4.5:1         | the RunControl warning pill and VerdictCard stale alert                                                                                                                                                                                                                                                                                                                                                  |

Passing pairs for reference: `--text-dim` dark 6.81:1; `--text-dim` light 4.53:1 (just passes); `--fail` light 4.56:1; `--pass` light 4.22:1 (fails, but only used as icon/dot colour, which needs 3:1, and next to text that carries the meaning).

- Owner: `apps/web/src/styles.css` token blocks (`:root,[data-theme="dark"]` lines 15-66, `[data-theme="light"]` lines 68-117) and the shadcn mapping (`--primary: var(--brand)` line 128).
- Design evidence: `docs/DESIGN.md` → "Every control reachable by keyboard with a visible focus ring", "Design tokens as CSS variables", accent `#4c8dff` for "selection, focus, primary button". WCAG 2.2 1.4.3 (text 4.5:1).
- Uncertainty: DESIGN.md names `#4c8dff` as the primary-button colour, and white text on it cannot reach 4.5:1. Step 2 keeps `#4c8dff` for selection, focus and links and introduces a darker solid for filled buttons. **That is a design-brief change.** Record it in DESIGN.md (see the last section) or get sign-off before shipping.

## Design decision

Fix the tokens, not the components. Every consumer inherits the fix, and the hierarchy text > dim > faint is preserved.

## Changes

1. `apps/web/src/styles.css` dark block: `--text-faint: #7f8590;` (5.01:1 on panel, 4.78:1 on raised `#17181c`, 4.54:1 on popover `#1b1d22`). Stays below `--text-dim` `#969daa`.
2. `styles.css`, both blocks: add `--brand-solid` for filled controls and point shadcn's `--primary` at it:
   - dark: `--brand-solid: #3172e4;` (white 4.51:1). Light: `--brand-solid: #2272d0;` (white 4.79:1).
   - mapping block (line 128): `--primary: var(--brand-solid);`. Keep `--ring: var(--brand)` and `--accent*` unchanged.
   - `@theme inline`: add `--color-brand-solid: var(--brand-solid);`.
   - `ui/button.tsx` default variant uses `bg-primary … hover:bg-primary/80`. `/80` lightens toward the panel; verify that hovered white text still reads (dark hover ≈ 3.9:1 is acceptable as transient state, but prefer `hover:bg-[color-mix(in_oklch,var(--brand-solid),white_8%)]`). Measure both states.
3. Light block: `--text-dim: #5a616d;` (6.02:1) and `--text-faint: #6b7380;` (4.62:1 on panel, 4.78:1 on white). Dim moves down so faint stays visibly lighter than dim.
4. Light block: `--warn: #a05d00;` (4.99:1 on panel, 5.17:1 on white). Recompute `--warn-soft` so text on it passes: keep `rgb(222 150 30 / 0.13)` and measure `#a05d00` on the composited result (target ≥4.5:1). If it falls short, use `rgb(222 150 30 / 0.10)`.
5. `viewport/AgentCursor.tsx:68`: the name tag is `text-white` on `bg-agent`. Add an `--on-agent` ink token to both blocks (dark `#14171c`, 6.60:1 on `#a78bfa`; light `#ffffff`, 4.64:1 on `#7c5ce6`), expose it in `@theme inline` as `--color-on-agent: var(--on-agent);`, and use `text-on-agent` on the tag. No existing token works in both themes.
6. Root cause guard: add `apps/web/test/contrast.test.ts`. It parses the two token blocks in `styles.css` with a regex, computes WCAG contrast (the 10-line luminance formula) and asserts these pairs ≥4.5 in both themes: `text`, `text-dim`, `text-faint` on `panel`/`raised`; `on-brand` on `brand-solid`; `warn`, `fail` on `panel`; `on-agent` on `agent`. Any future token edit that breaks a pair fails CI. Write it first and watch it fail on the current values.

## Scope

- Inherit: every `text-faint`, `text-dim`, `text-warn`, `bg-primary` consumer, and all shadcn components via `--primary`.
- Verify: the empty-state disabled Run (opacity 50%) is exempt as inactive. The Run button's inner `Kbd` (`RunControl.tsx:203`, `bg-white/20 text-primary-foreground`) still reads.
- Exclude: the viewport `--vp-*` palette, the result colormap, the fixture/load glyph colours (graphics, 3:1 rule; `--fixture` light is 3.17:1 and passes).

## Validation

- Product: dark and light, walk empty → setup → results → agent replay. Captions, counts, timestamps and hints are readable. Primary buttons are clearly blue and readable.
- Interface: verify hierarchy still reads: text > dim > faint in both themes.
- Repository: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test` → pass, including the new contrast test.

## Stop conditions

- Stop if the brief owner rejects a separate filled-button blue. In that case report that white-on-`#4c8dff` cannot meet AA, and propose dark text on `#4c8dff` instead (`#0c0d0f` on `#4c8dff` ≈ 6.3:1).

## Design documentation

- `docs/DESIGN.md` › Visual language: change "One accent for interaction (selection, focus, primary button): a cool blue `#4c8dff`" to say that filled buttons use `--brand-solid` (`#3172e4` dark / `#2272d0` light) so white labels meet 4.5:1, while `#4c8dff` stays the selection/focus/link accent.
