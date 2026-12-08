# anim-001: Run the progress row's looping indicators on the compositor

- **Status**: DONE (2026-12-07, animation-performance pass; see "Result" at the end)
- **Commit**: 9958c2e
- **Severity**: HIGH
- **Category**: Performance
- **Estimated scope**: 3 files (`styles.css`, `components/ui/spinner.tsx`, `components/ui/run-stages.tsx`), plus 1 guard test

## Problem

During a run (meshing and solving take minutes) the run row in the title bar
(`apps/web/src/components/shell/RunControl.tsx:207-215`) shows up to three looping
animations, and none of them can run on the compositor. Each one makes the main thread
restyle and repaint on every frame for the whole run, while the 3D viewport and the
session stream compete for the same thread.

1. The stage word shimmer animates `background-position` on text with
   `background-clip: text`. That property is paint-only and is never composited.

   ```css
   /* apps/web/src/styles.css:568-585, current */
   @utility shimmer {
     background: linear-gradient(90deg, var(--text-dim) 25%, var(--text) 50%, var(--text-dim) 75%);
     background-size: 200% 100%;
     background-clip: text;
     color: transparent;
     animation: shimmer 1.4s linear infinite;
     ...
   }
   @keyframes shimmer {
     from { background-position: 100% 0; }
     to { background-position: -100% 0; }
   }
   ```

2. `RunStages` (`apps/web/src/components/ui/run-stages.tsx:22-29`) animates `opacity` on an
   SVG `<rect>` (`.ld-steps-segment`). Chrome only composites animations on HTML elements,
   so an SVG child repaints the SVG on every frame.

3. `Spinner` (`apps/web/src/components/ui/spinner.tsx`) renders loading-dev's `Arc`, which
   rotates the SVG `<circle class="ld-arc-spin">` with `transform`. For the same reason
   (the target is an SVG child) this runs on the main thread.

## Target

All three loops animate only `transform` or `opacity`, and only on an HTML element.

- Shimmer: a `::before` overlay holding the highlight gradient (in the text, with
  `background-clip: text`) is not possible across a transform. Instead keep the word in
  `--text-dim` and slide a highlight copy, clipped to the word, with `translate`:
  the element gets `position: relative; color: var(--text-dim)`; `::after` has
  `content: attr(data-text)`, `position: absolute; inset: 0`, `color: var(--text)`,
  a `mask-image: linear-gradient(90deg, transparent 25%, black 50%, transparent 75%)` with
  `mask-size: 200% 100%`. Animating `mask-position` is again paint-only, so instead put
  the gradient on a wider inner layer and animate its `translate` from `-50%` to `0`
  over `1.4s linear infinite`. If that can't be done without new markup, accept new markup
  (a `<span aria-hidden>` holding the highlight) and keep the visible text unchanged.
- RunStages breathe: animate `opacity` on an HTML wrapper per segment, or, since only one
  segment breathes, cover the current segment with an absolutely positioned HTML `<span>`
  whose `opacity` breathes (`1600ms ease-in-out infinite alternate`, from 0 to 0.65,
  background `var(--press)`), leaving the SVG static.
- Spinner: stop the circle's own animation and rotate the wrapping `<span data-slot="spinner">`
  instead, `rotate` from `0` to `360deg` over loading-dev's arc duration (read it from
  `node_modules/loading-dev/dist/motion.js`), `linear infinite`. Keep `.spinner-delay`
  (the 300 ms hold) working: it animates `opacity`, so put the rotation on an inner span.
- Reduced motion: unchanged behaviour. No shimmer, no breathe, no spin.

## Repo conventions to follow

- Motion utilities live in `apps/web/src/styles.css` under `@layer utilities` or `@utility`
  (exemplar: `.panel-enter`, `@utility popover-motion`).
- Durations stay as they are today (1.4 s shimmer, 1600 ms breathe).

## Steps

1. Shimmer: rewrite `@utility shimmer` so the animated property is `translate` on an HTML
   element, as in Target.
2. RunStages: drop the `run-stage-breathe` keyframes on `.ld-steps-segment`; add the HTML overlay.
3. Spinner: set `.ld-arc-spin { animation: none }` inside `[data-slot=spinner]` and rotate an
   inner HTML span.
4. Add a guard test that fails if a `@keyframes` in `styles.css`, `run-stages.tsx` or `spinner.tsx`
   animates anything but `opacity`, `transform`, `translate`, `scale`, `rotate` (the test can parse
   the CSS text; `fade-edges` animates custom properties for a scroll timeline and is exempt).

## Boundaries

- Do not touch the progress bar, the stage words, or `RunControl.tsx` layout.
- Do not add dependencies; do not fork loading-dev.
- If the code differs from the excerpts above, stop and report.

## Verification

- **Mechanical**: `pnpm --filter @loadpath/web test`, then `pnpm check`. Gallery design-rule
  tests pass in both themes.
- **Measure**: DevTools Performance, 5 s recording with the run row showing (gallery
  `chrome` area, or a running mock run). Before: Paint events every frame and "Non-composited
  animation" in Insights. After: no per-frame Paint from the run row.
- **Feel check**: the shimmer still sweeps left to right once per 1.4 s; the current stage still
  breathes; the spinner still turns at the same speed. Under reduced motion all three are still.
- **Done when**: the Performance panel lists no non-composited animations while a run shows.

## Result

Done as described, with these specifics:

- `components/ui/shimmer.tsx` (new) renders the word plus an `aria-hidden` window, band and bright
  copy; classes are `stage-shimmer*`, not `shimmer`, because tw-animate-css already ships a
  `shimmer` utility (`tw-shimmer`, animating `background-position-x`) that silently applied too.
- `ui/spinner.tsx` turns an inner HTML span (`.spinner-turn`, 800 ms linear, loading-dev's arc
  duration); `[data-slot="spinner"] .ld-arc-spin { animation: none }` is unlayered because
  loading-dev's `<style>` is unlayered and beats any cascade layer.
- `ui/run-stages.tsx`: the current rect is `fill: transparent`; `.run-stage-now` breathes over it.
- Guard: `apps/web/test/composited-loops.test.ts` (keyframes only animate opacity/transforms except
  three listed one-shots; nothing animates loading-dev's `.ld-*` SVG parts).

Measured (headless Chrome 1280x800, gallery entries, 3 s trace, loops playing):

| Entry                                  | Paint/s | Style recalc/s | Layout/s |
| -------------------------------------- | ------- | -------------- | -------- |
| `runcontrol-solving-41-with-time-left` | 120 → 0 | 60 → 6.7       | 0 → 0    |
| `runcontrol-opening-a-study` (spinner) | 120 → 4 | 60 → 8         | 60 → 4   |
