# Use the app's easing curve on the progress bar and disclosure chevrons

Two small motion details don't follow the rest of the app:

- `apps/web/src/components/ui/progress.tsx` animates the bar's `width`. It is a 2 px bar with one
  200 ms transition per progress tick, so it is cheap, but every other animation in the app moves
  composited properties only. Animate `transform: scaleX()` from the left edge instead.
- The tree and verdict card chevrons (`apps/web/src/components/tree/TreeRow.tsx`,
  `apps/web/src/components/verdict/VerdictCard.tsx`) use Tailwind's default curve rather than the
  app's `var(--ease-out)`.

Both are small, self-contained changes; check that reduced motion still behaves as it does today.
