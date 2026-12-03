# Make the viewport face hover label legible

Written against: unavailable (no commits yet; working tree of 2026-12-02)

## Evidence chain

- Surface: `/` viewport. Hover any face of the part (the sample bracket), for example the hole `hole3` or the plate face `f2`.
- Problem: in the default dark theme the hover chip is near-white with white text. "hole3 Cylinder · f17" is unreadable (white on `#e9ecf1` measures **1.18:1**). Seen in the rendered app at 1280×800.
- Design evidence: `docs/DESIGN.md` → "Design tokens as CSS variables; never hard-code colours in components." `apps/web/src/styles.css` defines a paired surface/ink token for this exact chip in both themes: `--tip` / `--tip-ink` (dark `#e9ecf1` / `#14171c`, lines 46-47; light `#1b2430` / `#ffffff`, lines 97-98), exposed to Tailwind as `bg-tip` / `text-tip-ink` (lines 187-188).
- Owner: `apps/web/src/components/viewport/HoverLabel.tsx:45-51`:
  ```tsx
  className={`pointer-events-none absolute top-0 left-0 rounded-[6px] bg-tip ...`}
  ...
  <span className="num text-[12px] font-medium text-white">{label.name}</span>
  <span className="ml-2 text-[11px] text-white/60">{label.detail}</span>
  ```
- Scope and affected surfaces: `HoverLabel` only, rendered by `apps/web/src/components/viewport/Viewport.tsx`.
- Uncertainty: none. `text-tip-ink/60` on `#e9ecf1` is about 4.3:1 for the 11px detail. If a measured check needs 4.5:1, use `/70`.

## Design decision

Use the chip's paired ink token for its text so it reads in both themes, and stop hard-coding white.

## Reuse

- `bg-tip` + `text-tip-ink` (`styles.css`).

## Changes

1. Test first. Add `apps/web/test/no-raw-palette.test.ts`. It globs `src/components/**/*.tsx`, excluding `src/components/ui/**`, reads each file as text and fails on the regex `\b(text|bg|border|fill|stroke)-(white|black)\b` outside `ui/`. List the existing allowed hits explicitly in an allowlist inside the test, with a reason for each. Known current hits to triage: `AgentCursor.tsx` (`text-white` on `bg-agent` name tag; `stroke="white"` outline, an intentional SolidCraft cursor treatment), `RunControl.tsx:203` (`bg-white/20` on the Kbd inside the primary button), `ReportPage.tsx:213` (`print:bg-white print:text-black`, print output is intentionally black on white). Note that the AgentCursor name tag is white on `--agent` `#a78bfa` (about 2.7:1). It is tracked as a contrast finding in `interface-review.md` (H2), so allowlist it with a pointer to that finding rather than fixing it here. Before step 2, the test must fail on `HoverLabel.tsx`.
2. `apps/web/src/components/viewport/HoverLabel.tsx:49-50`
   - Change: `text-white` → `text-tip-ink`, and `text-white/60` → `text-tip-ink/70`.
   - Preserve: the imperative positioning (no React state per pointer move), `opacity` toggling, sizes, mono name.
   - Verify: hover `hole3` in dark: dark text on a light chip. Hover in light: white text on a dark chip.

## Scope

- Inherit: `HoverLabel`.
- Verify: the allowlist in the new test covers only intentional cases.
- Exclude: changing the `--tip` values, tooltip styling (`ui/tooltip.tsx` uses `bg-foreground`/`text-background`, a separate decision).

## Validation

- Product: in Fixture PM, hover faces before clicking. Each name is readable.
- Interface: both themes, over a grey part and over a result contour.
- System: the guard test is in place and lists every remaining raw white/black use with a reason.
- Repository: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test` → pass.

## Stop conditions

- Stop if `--tip`/`--tip-ink` have been removed or repurposed in `styles.css`.

## Design documentation

- None.
