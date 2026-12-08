# React plans: apps/web (second improve-react pass)

- **Commit**: 9958c2e plus uncommitted changes from other agents (`lib/commands.tsx`, `StudyTree.tsx`, `PropertiesPanel.tsx` and others were modified); line numbers are from the working tree of 2026-12-07.
- **Earlier pass**: `design-plans/react-001` to `react-006` (2026-12-02), all done (`design-plans/README.md`). Numbering continues from 007 so ids stay unique across both folders.
- **React Doctor** 0.9.23, run read-only with `npx -y react-doctor@latest --json` on a scratch copy of `apps/web`: score **65 (Needs work)**, 1 error, 70 warnings, 48 files. It was 59 in the first pass.
- **Stack**: React 19.3, Vite 8, TanStack Router (2 routes), Zustand 5, R3F 9 + drei 10 + three 0.187, Base UI via shadcn, Tailwind 4. No React Compiler. `oxlint` runs `react/exhaustive-deps` as an error and is clean, so missing-dependency bugs were not hunted by hand.

Rules for the executor: each plan is self-contained; read only the plan. A bug fix starts with the failing test the plan gives. After each plan run its focused tests, then `pnpm check` from the root. Don't commit unless asked.

## Order and status

| #   | Plan                                                                                            | Severity | Status         | Depends on                    |
| --- | ----------------------------------------------------------------------------------------------- | -------- | -------------- | ----------------------------- |
| 007 | [Item editor's OK sends only what changed](007-item-edit-keeps-concurrent-changes.md)           | HIGH     | DONE           | none                          |
| 008 | [One agent playback at a time](008-one-agent-playback-at-a-time.md)                             | HIGH     | DONE           | none                          |
| 009 | [Probe and Section say why when no result is drawn](009-result-tools-only-when-result-drawn.md) | MEDIUM   | DONE           | none (touches `Viewport.tsx`) |
| 010 | [Section volume through the scene slots](010-section-volume-through-scene-slots.md)             | MEDIUM   | DONE           | after 008 (same store file)   |
| 011 | [Measure, then BVH for pointer picking](011-bvh-pointer-picking.md)                             | MEDIUM   | DONE (adapted) | none                          |
| 012 | [Results survive quit, relaunch and a restart to update](012-results-survive-restart.md)        | HIGH     | OPEN (issue)   | none                          |

007 and 008 are independent and can run in parallel. 008 and 010 both edit `state/session-store.ts`; run them one after the other. 009 and 010 both touch `Viewport.tsx` only lightly (009 lines 120-121; 010 none), so they do not conflict.

Notes from running 007 to 010 (2026-12-07):

- 007: the baseline is `sentAtOpen`, because Fixture and Refine panels already name their editor target prop `opened`. The guard imports the root `test/source-scan.ts` (there is none under `apps/web/test`).
- 008: the new test waits 1.5 s first. An earlier test's `personActed()` leaves `lastPersonInput` set, which made every later batch play at once.
- 009: as written.
- 010: as written. The fake client builds its blob arrays from a `BlobArrays` record, so it needs no cast.

011 measurements (robot-arm-link, fine mesh, result skin 98,000 triangles, Chrome at 1440x900, 360 pointer moves over the part; synchronous pointermove handler time; the machine was shared with other agents, load average about 44, so the tails are noisy):

- Before: median 2.5 / 2.8 / 2.4 ms, p95 3.7 / 6.6 / 3.8 ms. three.js raycast alone (Node, same skin): median 2.3 ms, p95 2.4 ms. One run in three went over the 4 ms budget, so the plan went ahead.
- After: median 0.2 ms in every run, p95 1.0 / 1.3 / 2.4 ms (two noisy runs: 4.6, 8.5 ms). Raycast alone: median 0.01 ms, p95 0.04 ms. The remaining slow moves come where the pointer enters the part or crosses faces (hover state), not from the raycast.
- Adapted: the tree is built when the browser is idle after the surface or deformed copy changes, or on the first ray if one comes first (`components/viewport/bvh-raycast.ts`), not in `useMemo`. Building it takes 38 ms in Node and up to 115 ms in the browser, and the deformed copy is rebuilt on each deformation-scale keystroke. Built on the first ray, the first hover took 115 ms.

## Not planned (noted only)

- **"Changed while open" notice** for item editors (follow-up to 007): once OK sends only changed fields, the panel could say that the item changed under it. Needs a copy decision against `docs/DESIGN.md` first.
- **Narrow `useCommandContext`** (`components/shell/command-context.ts:84-95`): it shallow-subscribes to the whole UI store except hover, so the command bar, title bar menu, view toolbar, viewport menus and palette all re-render on each keystroke in an open editor (`mode.draft`) and on each camera gesture (`cameraTouchedAt`). Measure with "Highlight updates" before changing; carried over from the first pass.
- **Callout layout reads per frame** (`components/viewport/Callouts.tsx:24-43, 107-158`): `panelRects` runs `querySelectorAll` + `getBoundingClientRect` and each label reads `offsetWidth/offsetHeight` every frame while the view moves, after the previous frame wrote transforms. Cache panel rects with a `ResizeObserver` and label sizes on mount if a Performance recording during an orbit with ~10 probes shows forced layouts.
- **Glyph rebuilds on unrelated snapshots** (`Viewport.tsx:176-184` → `Glyphs.tsx:175-216`): `supportsOf`/`loadsOf` build new arrays per snapshot, so every command rebuilds all glyph matrices and patch geometries. Structural sharing by item id would stop it; measure on a study with many loads first.
- **Persisted UI state is not validated** (`state/ui-store.ts:490-499`): `merge` spreads stored `theme`, `colormap`, `banded`, `edges` and `treeCollapsed` unchecked (only `navPreset` is). A bad `theme` throws in `VIEWPORT_TOKENS[theme]`. Decode with a Schema in `merge`, as the repo does at every other boundary. LOW.
