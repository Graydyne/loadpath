# PropertyManager section headings sit below the PropertyManager title

Written against: unavailable (no commits yet; working tree of 2026-12-02)

## Evidence chain

- Surface: right inspector on `/` whenever a PropertyManager is open (Fixture, Force/Pressure/…, Material, Mesh, Targets, Mesh Control).
- Problem: the section headings ("Type", "Faces", "Magnitude", "Direction", "Name", "Density", "Strength"…) render at **16px**. The PropertyManager title above them ("Fixture", "Force", "Material") renders at **14px**, so the subordinate heading is bigger than its parent. Measured in Chrome with `getComputedStyle` on the `<legend>` elements (16px) and on `aside h2` (14px).
- Design evidence: `docs/DESIGN.md` → "Type: Inter (UI, 13px base, 12px dense rows)". The author's intent is in the source: `apps/web/src/components/inspector/PropertyManager.tsx:96` passes `text-[12.5px]`.
- Owner: `apps/web/src/components/inspector/PropertyManager.tsx`, function `Section`, line 96:
  ```tsx
  <FieldLegend className="mb-0 text-[12.5px] font-semibold">{title}</FieldLegend>
  ```
  Root cause: shadcn `FieldLegend` (`apps/web/src/components/ui/field.tsx:33`) applies `data-[variant=legend]:text-base`. That attribute selector has higher specificity than the plain `text-[12.5px]` utility, so tailwind-merge keeps both classes and the variant rule wins.
- Scope and affected surfaces: every caller of `Section`: `FixturePM.tsx`, `LoadPM.tsx`, `MaterialPM.tsx` (`Section title={def.name}`), `MeshPM.tsx`, `StudyPM.tsx`, `RefinePM.tsx`.
- Uncertainty: none.

## Design decision

Make the section heading render at the 12.5px the component already asks for, below the 14px PropertyManager title. Change it once in `Section`. Do not edit the generated shadcn file.

## Reuse

- Existing `Section` composition in `PropertyManager.tsx`.
- Exemplar of an attribute-variant override at matching specificity: `apps/web/src/components/shell/RunControl.tsx` and `Ribbon.tsx` use `aria-disabled:opacity-45`, the same pattern.

## Changes

1. `apps/web/src/components/inspector/PropertyManager.tsx:96`
   - Change: `className="mb-0 font-semibold data-[variant=legend]:text-[12.5px]"`. Remove the plain `text-[12.5px]`.
   - Preserve: `font-semibold`, `mb-0`, the `aside` slot, the FieldSet semantics.
   - Verify: open the Fixture PM. `getComputedStyle(document.querySelector('legend')).fontSize === "12.5px"`, and it is smaller than the `aside h2` title (14px).
2. Root cause, so this class of bug can't come back. Add a unit test next to the existing tests in `apps/web/test/`, named `pm-section.test.ts`. It reads `src/components/inspector/PropertyManager.tsx` as text and asserts that the `FieldLegend` className contains `data-[variant=legend]:text-`. This keeps the guard dependency-free, since the repo has no DOM test environment. Write the test first and confirm it fails before step 1.

## Scope

- Inherit: all six PropertyManagers.
- Verify: `MaterialPM` uses `Section title={def.name}` for the material name above the property table. Confirm it still reads as a sub-heading.
- Exclude: `ui/field.tsx` (generated), PropertyManager title size, any other typography.

## Validation

- Product: open each editor (Material → Choose, Fixtures → Fixed Geometry, External Loads → Force, Mesh, Targets, Mesh Control). Section headings read clearly as subordinate to the title.
- Interface: dark and light themes, inspector at its minimum width (296px) and its default (336px).
- System: no new token or primitive. Only the existing `Section` changes.
- Repository: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test` → all pass.

## Stop conditions

- Stop if `FieldLegend` in `ui/field.tsx` no longer carries `data-[variant=legend]:text-base`, since the root cause then differs.
- Stop if a designer has chosen 13px (`text-sm`) for section headings in DESIGN.md since this plan was written. Use that value instead of 12.5px.

## Design documentation

- After acceptance: in `apps/web/COMPONENTS.md`, add one sentence under the local-edits table saying that `FieldLegend` size overrides need the `data-[variant=legend]:` prefix.
