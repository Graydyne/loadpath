# 002 — Stop dropping the point when a Remote Load is edited

- **Status**: TODO
- **Commit**: unavailable (no commits; working tree of 2026-12-02)
- **Severity**: HIGH
- **Category**: Bugs & correctness
- **Rule**: Beyond the scan
- **Estimated scope**: 3 files plus 1 new lib module and 1 new test, ~70 lines

## Problem

Editing an existing Remote Load opens `LoadPM` with x/y/z point fields (`LoadPM.tsx` renders the "Point" section whenever `kind === "remote"`). The edit branch never sends the point:

    // apps/web/src/components/inspector/LoadPM.tsx:101-111 — current
    const res = item
      ? await exec({
          cmd: "item.update",
          id: item.id,
          patch: {
            value: text,
            direction,
            ...(target ? { target } : {}),
            ...(name && name !== item.name ? { name } : {}),
          },
        })
      : await exec({ cmd: "load.add", kind, value: text, direction, ...(kind === "remote" ? { point: pointVec } : {}), ... })

The web protocol type does not allow a point in the patch either:

    // apps/web/src/protocol/commands.ts:59-66 — current
    export interface ItemPatch {
      readonly name?: string
      readonly kind?: SupportKind | LoadKind
      readonly target?: Selector
      readonly value?: string
      readonly direction?: Direction
      readonly size?: string
    }

The server already accepts it. `packages/study/src/apply.ts:213-236` (`updateItem`) merges `command.patch` onto the item's original `load.add` command and re-decodes it, and the contract (`packages/contracts/src/commands.ts:227`) types `patch` as an open record. The in-browser mock (`apps/web/src/client/mock/mock-session.ts:550-552`) spreads the patch onto the item. So the only gap is the web client.

User impact: the user changes the point, presses OK, the editor closes as if it saved, and the study keeps the old point. Results are computed for a load location the user believes they changed.

Root cause: the web app hand-maintains its own `protocol/` types instead of deriving them from `@loadpath/contracts`, and the draft→command mapping lives untested inside a component.

## Target

1. `ItemPatch` gains `readonly point?: Vec3`.
2. The mapping from the LoadPM draft to a command becomes a pure, tested function, so the omission is caught by a test:

       // apps/web/src/lib/load-command.ts — new
       import type { Command, Direction, LoadItem, LoadKind, Selector, Vec3 } from "../protocol"
       export interface LoadDraft {
         readonly kind: LoadKind
         readonly value: string          // already parsed and normalised text
         readonly direction: Direction
         readonly target: Selector | null
         readonly point: Vec3 | null     // only for kind "remote"
         readonly name: string
       }
       export function loadCommand(item: LoadItem | undefined, d: LoadDraft): Command {
         const point = d.kind === "remote" && d.point ? { point: d.point } : {}
         if (item)
           return {
             cmd: "item.update",
             id: item.id,
             patch: {
               value: d.value,
               direction: d.direction,
               ...(d.target ? { target: d.target } : {}),
               ...point,
               ...(d.name && d.name !== item.name ? { name: d.name } : {}),
             },
           }
         return {
           cmd: "load.add",
           kind: d.kind,
           value: d.value,
           direction: d.direction,
           ...(d.kind !== "gravity" && d.target ? { target: d.target } : {}),
           ...point,
           ...(d.name ? { name: d.name } : {}),
         }
       }

3. `LoadPM.ok()` becomes `const res = await exec(loadCommand(item, { kind, value: text, direction, target, point: kind === "remote" ? pointVec : null, name }))`.

## Repo conventions to follow

- Pure logic in `src/lib/`, tested in `apps/web/test/*.test.ts` with vitest. Exemplar: `apps/web/test/selection.test.ts` testing `src/lib/selection.ts`.
- Protocol types live in `apps/web/src/protocol/` and are re-exported from `protocol/index`.

## Steps

1. Write `apps/web/test/load-command.test.ts` first. Case: an existing remote load `{ id: "load3", kind: "remote", point: [0,0,80], ... }` edited with draft point `[10, 0, 80]` → expect `cmd: "item.update"` and `patch.point` equal to `[10, 0, 80]`. Also: a new force → `load.add` with `target` and no `point`; gravity → no `target`. Run it and confirm it fails (the module does not exist yet).
2. Add `readonly point?: Vec3` to `ItemPatch` in `apps/web/src/protocol/commands.ts:59-66`.
3. Create `apps/web/src/lib/load-command.ts` as above. Fix import paths to match `protocol/index.ts` exports.
4. Replace the `exec` branches in `LoadPM.tsx:97-125` with a single `exec(loadCommand(...))`. Keep the `reason` guard and `close()` on success.
5. Add a case to `apps/web/test/mock-session.test.ts`: add a remote load, `item.update` it with `patch: { point: [10, 0, 80] }`, and assert the snapshot's load has `point` `[10, 0, 80]`.
6. Run tests until they are green.

## Boundaries

- Do NOT change server code in `packages/study` (it already supports this). If step 5 fails because the mock drops `point`, fix only the mock's `item.update` branch.
- Do NOT change the PM layout or copy.
- STOP if `packages/contracts` has since closed `patch` to a fixed field list without `point`. Report it; the fix then belongs in contracts first.

## Verification

- **Mechanical**: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test`. The new tests pass. `npx react-doctor@latest --scope changed` does not drop the score.
- **Behavior check**: `/?mock=1` → Sample part → External Loads → Remote Load. Pick a face, set point `0, 0, 80`, OK. Double-click the remote load in the tree, change x to `10`, OK. Reopen it: x shows `10`. The activity dock records the update.
- **Done when**: the reopened editor shows the edited point and all checks pass.
- **Follow-up (file an issue, do not do here)**: derive `apps/web/src/protocol/commands.ts` from `@loadpath/contracts` so client and server types cannot drift.
