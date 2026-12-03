# 004 — Keep the Activity dock at the bottom only when the user is already there

- **Status**: TODO
- **Commit**: unavailable (no commits; working tree of 2026-12-02)
- **Severity**: MEDIUM
- **Category**: Bugs & correctness
- **Rule**: Beyond the scan (also clears `react-doctor/js-set-map-lookups` at `ActivityDock.tsx:137,143,180`)
- **Estimated scope**: 1 file, ~30 lines

## Problem

    // apps/web/src/components/activity/ActivityDock.tsx:255-262 — current
    <div
      // An inline ref callback runs on every commit, keeping the newest entry in view without an effect.
      ref={(el) => {
        if (el) el.scrollTop = el.scrollHeight
      }}
      className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
    >

The ref is a new function every render, so React detaches the old ref and attaches the new one on every commit, and the scroll jumps to the bottom each time. `ActivityDock` subscribes to `snapshot` (line 192), which changes on every command a person or agent sends. Reading older history while an agent works means being thrown to the bottom on each agent step. The comment states the jump is intended on every commit. The defect is that it ignores whether the user scrolled away. Runtime confirmation: scroll up mid-way during `?demo=agent` and watch.

The same component does O(n²) lookups over history: `historyIds.includes(...)` inside `flatMap`/`map` at lines 137, 143, 180, and `historyIds.indexOf` in `nextAfter`.

## Target

Stick to the bottom only when the user was within 24px of it before the update. Keep this as a ref callback (no effect), with the "was at bottom" flag tracked on scroll:

    const pinned = useRef(true)
    ...
    <div
      ref={(el) => {
        if (el && pinned.current) el.scrollTop = el.scrollHeight
      }}
      onScroll={(e) => {
        const el = e.currentTarget
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
      className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
    >

For the lookups, build once per `GroupBlock` render:

    const historyIndex = new Map(snap.history.map((h, i) => [h.id, i] as const))
    // includes(id) → historyIndex.has(id); indexOf(id) → historyIndex.get(id)

## Repo conventions to follow

- The codebase avoids `useEffect` for DOM sync where a ref callback works (this file, `HoverLabel.tsx`). Keep that style.

## Steps

1. Add `const pinned = useRef(true)` in `ActivityDock` (import `useRef`).
2. Replace the ref callback and add `onScroll` as above. Update the comment to one line: "Follow the newest entry unless the user scrolled up."
3. In `GroupBlock` (lines 134-146, 178-182), replace `historyIds.includes`/`indexOf` with a `Map` built once at the top of the function. Keep `atTail` semantics identical: the slice from the first change's index to the end must be contained in `changes`.
4. Changing the filter toggle (All/Changes/Agents) should re-pin. In `setFilter`'s handler, set `pinned.current = true`.

## Boundaries

- Do not change grouping, copy or undo behaviour.
- No new dependencies.

## Verification

- **Mechanical**: `npx react-doctor@latest --scope changed` clears `js-set-map-lookups` for this file, and the score does not drop. `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test`.
- **Behavior check**: `/?demo=agent`. While entries stream, scroll the dock up by a few rows. New entries arrive and the view stays where you put it. Scroll back to the bottom: following resumes. "Undo these N changes" still appears only on the newest group.
- **Done when**: scrolled-up position survives agent activity, and the checks pass.
