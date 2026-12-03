# 003 — Rename `CommandSpec.enabled` to `disabledReason`

- **Status**: TODO
- **Commit**: unavailable (no commits; working tree of 2026-12-02)
- **Severity**: MEDIUM
- **Category**: Maintainability & architecture
- **Rule**: Beyond the scan (user rule: "If a function can be misused, change the API so it can't be.")
- **Estimated scope**: 6 files, mechanical rename, plus one line in CommandPalette

## Problem

    // apps/web/src/lib/commands.tsx:72-73 — current
    /** Returns why the command can't run now, or null when it can. */
    readonly enabled?: (c: Ctx) => string | null

The name says the opposite of the value. Every call site reads inverted:

    // components/shell/useShortcuts.ts:26
    if (cmd.enabled?.(ctx)) return            // means: if DISABLED, bail
    // lib/commands.tsx:627
    if (cmd.enabled?.(ctx)) return
    // components/palette/CommandPalette.tsx:38
    if (!c.enabled?.(now)) c.run(now)         // means: if ENABLED, run
    // components/palette/CommandPalette.tsx:56, components/shell/Ribbon.tsx:29, components/viewport/ViewToolbar.tsx:33
    const reason = cmd.enabled?.(ctx) ?? null

A contributor who adds `if (cmd.enabled?.(ctx)) cmd.run(ctx)` (the natural reading) runs every disabled command and none of the enabled ones. The compiler cannot catch it, because both readings type-check.

Also, in the same file: `CommandPalette.tsx:34` reads `const ctx = open ? commandContext() : null`. That is an imperative store read during render, so the palette's disabled reasons do not update while it is open (e.g. a run finishes). `useCommandContext()` exists at `lib/commands.tsx:652`.

## Target

    // lib/commands.tsx — target
    /** Why the command can't run now, or null when it can. */
    readonly disabledReason?: (c: Ctx) => string | null

Plus a helper so call sites stop re-implementing the check:

    export const canRun = (cmd: CommandSpec, c: Ctx): boolean => (cmd.disabledReason?.(c) ?? null) === null

Call sites become `if (!canRun(cmd, ctx)) return` and `const reason = cmd.disabledReason?.(ctx) ?? null`.

## Repo conventions to follow

- Single command registry in `lib/commands.tsx`. Keep helpers there next to `needGeometry`/`both`.

## Steps

1. Rename the field in `CommandSpec` and on every command object in `lib/commands.tsx` (`enabled:` → `disabledReason:`). Use TypeScript errors as the checklist: `pnpm --filter @loadpath/web typecheck`.
2. Add `canRun` and use it at `useShortcuts.ts:26`, `commands.tsx:627` and `CommandPalette.tsx:38`.
3. `Ribbon.tsx:29`, `ViewToolbar.tsx:33`, `CommandPalette.tsx:56`: `cmd.disabledReason?.(ctx) ?? null`.
4. `CommandPalette.tsx:34`: replace `const ctx = open ? commandContext() : null` with `const ctx = useCommandContext()` and render groups only when `open`. Remove the now-unused import if any.
5. Grep `enabled?.(` and `enabled:` across `apps/web/src` → zero hits outside unrelated code.

## Boundaries

- No behaviour change: same commands are enabled and disabled in the same states.
- Do not touch `packages/*`.

## Verification

- **Mechanical**: `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test`; `npx react-doctor@latest --scope changed` does not drop the score.
- **Behavior check**: `/?mock=1`. Before opening a part, Material/Targets/Check in the ribbon are disabled with "Open a part first." tooltips. ⌘R does nothing. After the sample part loads, they enable. ⌘K lists "Link SolidCraft" disabled with its reason. Open ⌘K, leave it open while `?demo=agent` runs: the disabled reasons update.
- **Done when**: the identifier `enabled` is gone from `CommandSpec`, all call sites use `canRun`/`disabledReason`, and the checks pass.
