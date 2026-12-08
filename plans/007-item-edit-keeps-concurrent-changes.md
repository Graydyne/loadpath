# 007 — An item editor's OK sends only what the person changed

- **Status**: DONE
- **Commit**: 9958c2e plus the uncommitted working tree of 2026-12-07 (other agents were editing; line numbers are from the working tree)
- **Severity**: HIGH
- **Category**: Bugs & correctness
- **Rule**: Beyond the scan
- **Estimated scope**: 1 new lib module, 3 panels and `lib/load-command.ts` edited, 1 new test file, ~90 lines

## Problem

The three item editors (fixture, load, mesh control) copy the item into local state when they open, and on OK send an `item.update` whose patch carries **every** field, changed or not. Loadpath's premise is a person and an agent editing one study at once. If an agent changes the item while its editor is open (MCP `item.update`, a proposal accepted, an undo), the person's OK silently writes the old values back, and the history credits the person with it.

    // apps/web/src/components/inspector/FixturePanel.tsx:47-59 — current
    // What OK sends; the part shows it as a draft until then (useDraft).
    const command: CommandJson | null = !target
      ? null
      : item
        ? {
            cmd: "item.update",
            id: item.id,
            patch: { kind, target, ...(name && name !== item.name ? { name } : {}) },
          }
        : { cmd: "support.add", kind, target, ...(name ? { name } : {}) }
    useDraft(command, tokenFaces(pick))

    const ok = async () => (command ? exec(command, { quiet: true }) : null)

    // apps/web/src/components/inspector/RefinePanel.tsx:34-45 — current
    const command: CommandJson | null =
      reason || !target || !parsed.ok
        ? null
        : item
          ? {
              cmd: "item.update",
              id: item.id,
              patch: { target, size: parsed.text, ...(name && name !== item.name ? { name } : {}) },
            }
          : { cmd: "mesh.refine", target, size: parsed.text, ...(name ? { name } : {}) }
    useDraft(command, tokenFaces(pick))
    const ok = async () => (command ? exec(command, { quiet: true }) : null)

    // apps/web/src/components/inspector/LoadPanel.tsx:149-153 — current
    const sent = reason || !parsed.ok ? null : draft(parsed.text)
    const command = sent ? loadCommand(item, sent) : null
    useDraft(command, tokenFaces(pick))
    const ok = async () => (command ? exec(command, { quiet: true }) : null)

    // apps/web/src/lib/load-command.ts:54-60 — current
    export function loadCommand(item: LoadView | undefined, d: LoadDraft): CommandJson {
      if (item)
        return {
          cmd: "item.update",
          id: item.id,
          patch: { ...fields(d), ...(d.name && d.name !== item.name ? { name: d.name } : {}) },
        }

Scenario: Force-1 is 500 N, -Z. The person opens it and starts choosing +X. Meanwhile the agent sets it to 750 N. The person clicks OK: the patch is `{ value: "500 N", direction: "+X", target: "hole3" }`, so the load goes back to 500 N. The `name !== item.name` test compares with the _live_ item, so an agent's rename is reverted the same way (the panel still holds the old name, which now differs).

The state (`kind`, `value`, `name`, …) is mount-time on purpose (the panels are keyed per editor so they start fresh, `Inspector.tsx:26-27`). What is missing is the baseline: nothing remembers what the panel held when it opened, so OK cannot tell an edit from an untouched field.

## Target

One pure function decides what an edit sends: the patch fields that differ from the command the panel would have sent the moment it opened. Unchanged fields are left out, so the session keeps whatever they are now. Nothing changed means nothing is sent and the editor just closes.

    // apps/web/src/lib/edit-command.ts — new
    import type { CommandJson } from "@loadpath/contracts"

    /**
     * What an item editor's OK sends: an item.update keeps only the patch fields that differ from
     * the command the editor held when it opened, so a field someone else changed meanwhile, and
     * that was left alone here, keeps their value. Null when nothing changed. An add goes as it is.
     */
    export function changedOnly(now: CommandJson, opened: CommandJson | null): CommandJson | null {
      if (now.cmd !== "item.update" || opened?.cmd !== "item.update" || opened.id !== now.id)
        return now
      const before: Readonly<Record<string, unknown>> = opened.patch
      const kept = Object.entries(now.patch).filter(
        ([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k]),
      )
      if (kept.length === 0) return null
      return { ...now, patch: Object.fromEntries(kept) as typeof now.patch }
    }

If `as typeof now.patch` does not typecheck, narrow `now` first (`const update: Extract<CommandJson, { cmd: "item.update" }> = now`) and cast to `typeof update.patch`. Do not use `any`.

Each panel remembers its first command and sends through `changedOnly`:

    // target, in each of the three panels (FixturePanel shown)
    const opened = useState(command)[0]
    const ok = async () => {
      if (command === null) return null
      const send = changedOnly(command, opened)
      // Nothing changed here: close without a history entry (the session refuses an empty patch).
      if (send === null) {
        close()
        return null
      }
      return exec(send, { quiet: true })
    }

and the full patch always carries a non-empty name, so the name is compared with the opened one, not the live item:

    // FixturePanel.tsx and RefinePanel.tsx: in the item.update branch
    ...(name ? { name } : {})
    // lib/load-command.ts:59
    patch: { ...fields(d), ...(d.name ? { name: d.name } : {}) },

`useDraft(command, …)` keeps receiving the full `command`: the preview shows the item as the panel holds it.

## Repo conventions to follow

- Pure decision in `lib/`, tested in `apps/web/test/` at the module boundary; components stay thin. Exemplar: `lib/load-command.ts` and `test/load-command.test.ts`.
- Bug fixes start with a failing test (`AGENTS.md`, `docs/ARCHITECTURE.md` "Ground rules").
- Source-scan guard tests use `test/source-scan.ts` (`walk`, `stripComments`), as `test/no-cmd-literal.test.ts` does.
- `close` already exists in all three panels (`useUi((s) => s.closeEditor)`).

## Steps

1. Create `apps/web/test/edit-command.test.ts`. Import `changedOnly` from `../src/lib/edit-command` (the import fails until step 3; that is the failing test). Cases:
   - `changedOnly` keeps only changed fields: opened `{cmd:"item.update", id:"load-1", patch:{value:"500 N", direction:"-Z", target:"hole3"}}`, now the same with `direction:"+X"` → patch `{direction:"+X"}`.
   - returns `null` when every field is equal (compare with `JSON.stringify`, so arrays such as a remote load's `point` compare by value).
   - returns `now` unchanged for a `load.add`, for `opened === null`, and when the ids differ.
   - Round trip through the mock (copy `snapshot()`, `you` and the mock setup from `test/load-command.test.ts`): import `l-bracket.step`; as `you` add `{cmd:"load.add", kind:"force", target:"hole3", value:"500 N", direction:"-Z"}`; read the load with `loadsOf`; `opened = loadCommand(load, {kind:"force", value:"500 N", direction:"-Z", target:"hole3", name: load.name})`; as an agent (`{kind:"agent", name:"Claude"}`) execute `{cmd:"item.update", id: load.id, patch:{value:"750 N"}}`; `now = loadCommand(load, {…same, direction:"+X"})`; execute `changedOnly(now, opened)` as `you`; expect the load's `command.value` to be `"750 N"` and its direction `"+X"`.
   - Guard: every `.tsx` under `src/components/inspector/` whose comment-stripped source contains `"item.update"` or `loadCommand(` also contains `changedOnly(`. Explain in a comment: an editor that sends its whole state reverts what an agent changed while it was open.
2. Run `pnpm --filter @loadpath/web exec vitest run test/edit-command.test.ts` and confirm it fails.
3. Create `apps/web/src/lib/edit-command.ts` with `changedOnly` exactly as in Target.
4. `FixturePanel.tsx`: import `changedOnly`; in the update branch change `...(name && name !== item.name ? { name } : {})` to `...(name ? { name } : {})`; replace line 59 (`const ok = …`) with the target `opened` + `ok`. `useState` is already imported.
5. `RefinePanel.tsx`: the same two edits (name at line 41, `ok` at line 45).
6. `LoadPanel.tsx`: import `changedOnly`; replace line 153 with the target `opened` + `ok`.
7. `lib/load-command.ts:59`: `...(d.name ? { name: d.name } : {})`. `test/load-command.test.ts` still passes: its drafts use `name: ""`.
8. Run the focused tests (`edit-command`, `load-command`, `draft-preview`, `agent-parity`), then `pnpm check`.

## Boundaries

- Do NOT change the add path (`support.add`, `load.add`, `mesh.refine`): `changedOnly` returns adds unchanged.
- Do NOT change `useDraft` or what the preview draws.
- Do NOT add a "changed while open" notice or change `PropertiesPanel`; that is a separate copy decision (see `plans/README.md`).
- Do NOT touch `contracts` or the server: `item.update` already takes a partial patch (`docs/ARCHITECTURE.md`, Commands).
- STOP if the panels no longer build `item.update` as quoted above; report the drift.

## Verification

- **Mechanical**: `pnpm --filter @loadpath/web exec vitest run test/edit-command.test.ts test/load-command.test.ts test/draft-preview.test.ts test/agent-parity.test.ts`, then `pnpm check` from the root. `npx react-doctor@latest --scope changed` must not lower the score (this is not a rule-backed finding).
- **Behavior check**: the concurrent case is covered by the mock round-trip test in step 1 (the app has no in-page way to act as an agent mid-edit). In the app (`pnpm --filter @loadpath/web dev`, open `/?mock=1`, open the sample bracket, add a force): (a) edit it, change only the value, OK: the tree shows the new value and one history row; (b) edit it, rename it, OK: the new name shows; (c) edit it and click OK without changing anything: the editor closes, the activity feed gets no new row, and no error toast appears.
- **Done when**: the tests pass, the guard holds, `pnpm check` is green, and the behaviour check keeps the agent's value.
