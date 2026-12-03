# Show one quality label per state everywhere

Written against: unavailable (no commits yet; working tree of 2026-12-02)

## Evidence chain

- Surface: `/` with results. Viewport legend (top of the legend card), activity dock "run finished" rows, and the VerdictCard in the inspector.
- Problem: for an amber result the verdict says **"Trusted with caveats"**, but the legend and the activity row show **"Trusted"** (amber dot). For a red result, the compact pill would say **"Not"**. Rendered in `?demo=agent` (first run, before the fillet): the legend reads "Trusted" while the verdict reads "Trusted with caveats".
- Design evidence: `docs/DESIGN.md` → "a Verdict card … with a quality badge (green / amber / red)". The badge is the trust signal. Dropping the qualifier makes caveated results look clean.
- Owner: `apps/web/src/components/verdict/VerdictCard.tsx:70-80`:
  ```tsx
  export function QualityPill({ badge, compact }: { badge: QualityBadge; compact?: boolean }) {
    ...
        {compact ? b.label.split(" ")[0] : b.label}
  ```
  Consumers passing `compact`: `apps/web/src/components/viewport/Legend.tsx:30` and `apps/web/src/components/activity/ActivityDock.tsx:95`.
- Scope and affected surfaces: `QualityPill` plus both compact call sites.
- Uncertainty: the legend card grows wider for "Trusted with caveats" (about 140px). The legend has no fixed width, so check it at 1280×800.

## Design decision

Delete the `compact` mode. A quality state has exactly one label (`BADGE[badge].label`) in every placement.

## Reuse

- `BADGE` map and `QualityPill` in `VerdictCard.tsx`. Nothing new.

## Changes

1. `apps/web/src/components/verdict/VerdictCard.tsx:70-80`
   - Change: remove the `compact` prop from the signature and render `{b.label}`.
   - Preserve: Tip with `label` and `detail`, `tabIndex={0}`, the colour classes.
   - Verify: TypeScript reports no remaining `compact` usages.
2. `apps/web/src/components/viewport/Legend.tsx:30` → `<QualityPill badge={badge} />`.
3. `apps/web/src/components/activity/ActivityDock.tsx:95` → `<QualityPill badge={item.summary.quality.badge} />`.
4. Root cause (the API allowed a lossy label). Removing the prop removes the misuse. No test infrastructure for components exists, so no extra test. The type change is the guard.

## Scope

- Inherit: legend, activity dock, verdict card.
- Verify: `viewport/Legend.tsx` at 1280×800 with an amber result and the clipped-peak note visible. The legend must not overlap the metadata block or the triad. If it does, that is `interface-review.md` finding H5, so implement that plan.
- Exclude: badge colours and copy in `BADGE`.

## Validation

- Product: run `?demo=agent`. During the first result (amber), legend, activity row and verdict all say "Trusted with caveats".
- Interface: dark and light themes; activity dock at minimum height (96px) where the row wraps.
- Repository: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test` → pass.

## Stop conditions

- Stop if product decides on distinct short labels (e.g. "Caveats"). In that case add them to `BADGE` as an explicit `short` field instead of string splitting.

## Design documentation

- None.
