# Make the result legend and viewport annotations match the brief, without overlapping

Written against: unavailable (no commits; working tree of 2026-12-02)
Covers `interface-review.md` findings H5 (overlap) and M2 (brief conformance).

## Evidence chain

- Surface: `/` with a result plot shown (Results → Stress1, or after any run). Rendered in `?demo=agent` at 1512×824 and in `?mock=1` at 1280×800, dark and light.
- Problems:
  1. **Overlap (H5).** With the clipped-peak note visible (singular corner, first agent run), the legend card grew to about 340px tall. Because it is vertically centred (`top-1/2 -translate-y-1/2`), its top covered the "Deformation" row of the metadata list and its bottom covered the triad. The height clamp `h-[clamp(96px,calc(100cqh-270px),260px)]` (`viewport/Legend.tsx:38`) reserves room for the bar only. The quality pill, title, "Out of date", yield line and the three-line clipped note are added on top. Without the note, at the same size: legend 252–542px, metadata ends at 240px, triad starts at 558px, a 12–16px margin.
  2. **Unit notation (M2).** The legend title reads "von Mises (MPa)" (`lib/plot.ts:76-77`: `title: "von Mises", unit: "MPa"`). DESIGN.md: title "von Mises (N/mm^2 (MPa))". The report package already uses "N/mm² (MPa)" (`packages/report/src/sections.ts:221`).
  3. **Yield marker (M2).** DESIGN.md: "yield strength marked with a red arrow on the legend". Code: a dashed line in the text colour (`Legend.tsx:59`, `border-dashed border-text`). When yield is above the scale, the only cue is the text "Yield 276.0 MPa · above scale".
  4. **Deformation scale text (M2).** DESIGN.md: "Deformation scale: 1,240". Code: a `dt` "Deformation" with `dd` "×3.65" (`viewport/Viewport.tsx:194-197`).
  5. **Max/min annotations (M2).** DESIGN.md: "max/min annotations". None are drawn. Peak locations already exist in the summary: `peaks.vonMises.at`, `peaks.displacement.at`, `peaks.safetyFactor.at` (`protocol/results.ts:24-41`). There is no minimum location for stress or displacement.
- Design evidence: `docs/DESIGN.md` › "Viewport" bullet.
- Owner: `apps/web/src/components/viewport/Legend.tsx`, `apps/web/src/lib/plot.ts`, `apps/web/src/components/viewport/Viewport.tsx`, `apps/web/src/components/viewport/Probes.tsx` (leader-line label exemplar).
- Uncertainty: there is no min location for stress or displacement, so only the max (and the factor-of-safety min) can be annotated without a protocol change. File an issue for min locations; do not invent them.

## Design decision

Keep the legend on the left (SolidWorks convention), but lay out the overlay column as a flex stack that cannot overlap. Use SolidWorks notation and markers exactly as the brief lists them.

## Reuse

- Tokens `--fail` (red arrow), `--overlay`, `--shadow-pop`; `.num` for numbers.
- Leader-line label: `viewport/Probes.tsx` (drei `<Html>` + SVG line + overlay chip). Reuse it for Max/Min markers via a `label` prop rather than a new component.
- `formatValue` from `@loadpath/viewport`.

## Changes

1. Overlap: `apps/web/src/components/viewport/Viewport.tsx:181-215` and `Legend.tsx:23-27`.
   - Change: wrap the metadata `<dl>` and the `<Legend>` in one absolutely positioned column, `pointer-events-none absolute top-3 left-3.5 bottom-[84px] flex flex-col gap-2`, where 84px = triad 64px + 20px margin. The legend becomes a normal child (`pointer-events-auto`, no `absolute`/`top-1/2`/`translate`), with `min-h-0 flex shrink` and its bar area `flex-1 min-h-[96px] max-h-[260px]` instead of the `clamp(…100cqh-270px…)` height.
   - Preserve: legend on the left, its contents and order, the container query on the viewport (still used by the toolbar).
   - Verify: at 1280×800 with the clipped note and "Out of date" both shown, legend top sits ≥8px below the metadata and its bottom sits above the triad. Use the stale state: run, then edit a load.
2. Units: `apps/web/src/lib/plot.ts:77` → `unit: "N/mm^2 (MPa)"`. `Legend.tsx:31-33` already renders `title (unit)`, so this gives "von Mises (N/mm^2 (MPa))". Update `apps/web/test/plot.test.ts` if it asserts the unit. Probes read `p.unit` from the field: check `PartMesh.tsx` where probes are created, and keep probe labels short ("MPa") by giving `PlotField` a separate `probeUnit: "MPa"`.
3. Yield arrow: `Legend.tsx:54-62`.
   - Change: replace the dashed line with a left-pointing red arrow at the yield position: an inline SVG 10×8 triangle `fill="var(--fail)"` placed just right of the bar, plus a 1.5px `bg-fail` tick across the bar. When yield is above the scale, put the arrow at the top edge pointing up, and keep the text. Legend footer text: "Yield 276.0 N/mm^2 · red arrow" / "· above scale".
   - Verify: with a material whose yield is inside the range (set a low-yield custom material, e.g. 100 MPa), the arrow sits at the right tick.
4. Deformation scale: `Viewport.tsx:194-197` → `dt` "Deformation scale", `dd` `{deformed ? (trueScale ? "1 (true scale)" : formatValue(scale, 3)) : "off"}`. Format with grouping: `new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 }).format(scale)` so 1240 reads "1,240".
5. Max/min annotations: in `Viewport.tsx`, when `field` is shown, render two markers with the `Probes` visual: "Max: 208.7" at `peaks.vonMises.at` (stress plot), at `peaks.displacement.at` (displacement plot), or "Min: 1.32" at `peaks.safetyFactor.at` (FoS plot). Extend `Probes` with an optional `label` prefix and make it accept a `markers` array (`{ id, at, value, unit, label }`). Do not add these to the ui-store probe list.
6. Root cause: DESIGN.md's viewport bullet is the contract. Add `apps/web/test/plot.test.ts` assertions for the unit string, so the notation can't silently drift back.

## Scope

- Inherit: all three plots.
- Verify: light theme (red arrow on `#fafbfc` overlay); the stale state; reduced motion.
- Exclude: colormap, banding, the Verdict card's "MPa" units (DESIGN.md asks for the notation "where engineers expect it"; the legend title is the stated place).

## Validation

- Product: an engineer from SolidWorks recognises the legend title, the yield arrow and the Max label.
- Interface: 1280×800 and 1512×824 (largest available), dock expanded and collapsed (the viewport gets taller), legend with and without the clipped note.
- Repository: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test` → pass.

## Stop conditions

- Stop if product moves the legend to a different position. The overlap fix then changes.
- Stop if the protocol adds min locations. Then annotate min for stress and displacement too.

## Design documentation

- None. This brings the code to the brief.
