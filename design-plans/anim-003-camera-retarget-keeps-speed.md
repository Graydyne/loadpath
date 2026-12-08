# anim-003: A view change that interrupts another keeps the camera's speed

- **Status**: DONE (2026-12-07)
- **Commit**: 9958c2e
- **Severity**: MEDIUM
- **Category**: Interruptibility
- **Estimated scope**: 2 files (`lib/camera-focus.ts`, `components/viewport/CameraRig.tsx`) plus a test

## Problem

Standard views are on number keys (`apps/web/src/lib/commands.tsx:234`, `1`–`7` and `mod+digit`),
Normal To on `8`, fit on `f`, Previous View on `mod+alt+z`. Each eases the camera over
`FOCUS_MS = 700` (`lib/camera-focus.ts:18`) with a cubic ease-in-out
(`lib/camera-focus.ts:124`):

```ts
const ease = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
```

When a new request arrives mid-move, `glide` in `components/viewport/CameraRig.tsx:150-158`
starts a fresh move from the current pose:

```ts
const glide = (to: Orbit, remember = true) => {
  const from = now()
  ...
  move.current = { from, to, start: performance.now() }
```

The position is continuous, but the speed drops to zero and the camera accelerates again
from rest: pressing `1` then `3` quickly makes the view stall for ~100 ms halfway, then
creep. The motion is the right idea (it explains where the view turned); only the hand-off is wrong.

## Target

- A move that **starts from rest** keeps today's curve: 700 ms cubic ease-in-out.
- A move that **replaces a move still in flight** starts at speed: 500 ms cubic ease-out,
  `k = 1 - (1 - t) ** 3`. 500 ms because the camera is already moving and part-way there.
- Reduced motion: unchanged (cut).

## Steps

1. In `lib/camera-focus.ts`, export a second easing and let `orbitAt` take it:
   `export function orbitAt(from, to, t, curve: "inOut" | "out" = "inOut")`, with
   `easeOut = (t) => 1 - (1 - t) ** 3`. Export `RETARGET_MS = 500`.
2. In `CameraRig.tsx`, store the curve and duration on `move.current`
   (`{ from, to, start, ms, curve }`). In `glide`, if `move.current !== null` when it is called,
   use `{ ms: RETARGET_MS, curve: "out" }`, else `{ ms: FOCUS_MS, curve: "inOut" }`.
   In `useFrame` divide by `m.ms` and pass `m.curve`.
3. Add a unit test in the existing camera-focus tests: for `curve: "out"`, the pose at
   `t = 0.1` is already more than 25 % of the way (`k > 0.25`), and for `"inOut"` it is under 1 %.

## Boundaries

- Do not change `focusOrbit`, `turnToward`, the fit maths, or the default camera
  (another change owns the default camera).
- Gestures still cancel any move (`CameraRig.tsx:131-142`), unchanged.

## Verification

- **Mechanical**: `pnpm --filter @loadpath/web test`, then `pnpm check`.
- **Feel check**: press `1`, then `3` 200 ms later: the camera bends toward the new view
  without a stall. Press `7` from rest: same gentle start and landing as before.
  Record with the Performance panel: frame times stay under 16.7 ms throughout.
- **Done when**: chained view keys never show a visible stop mid-turn.

## Result (2026-12-07): done, with one change to the plan

The plan's fixed 500 ms cubic ease-out for a replacing move removed the stall but jolted the
camera when the key was pressed early in a move (computed hand-off at 200 ms into Iso → Front:
1.18 °/frame before, 11.9 after). Instead the replacing move leaves at the speed the camera has: a
cubic Hermite whose starting slope is the current speed (turn plus zoom change per ms, scaled to
the move; capped at 3, which is the plan's ease-out) and lands gently, over `RETARGET_MS = 500`.

- `lib/camera-focus.ts`: `MoveCurve`, `Move`, `startMove(from, to, now, replacing)`, `poseAt(move, now)`;
  `orbitAt` takes the curve. `CameraRig.tsx` keeps a `Move` and calls these (built on the landed
  `OPENING_VIEW` default-camera change; gestures and reduced motion unchanged).
- Test: `apps/web/test/camera-focus.test.ts` "camera moves": from rest the first frame turns under
  0.1°; a replacing move pressed at 100/200/350/500 ms keeps 0.6x to 1.6x the turn rate it had.

Hand-off, Iso → Front then Left (°/60 Hz frame, just before → first frames after):

| Pressed at | Before this change      | Plan as written   | Now               |
| ---------- | ----------------------- | ----------------- | ----------------- |
| 200 ms     | 1.18 → 0.01, 0.05, 0.13 | 1.18 → 11.9, 11.1 | 1.18 → 1.59, 2.19 |
| 400 ms     | 3.04 → 0.01, 0.04, 0.11 |                   | 3.04 → 3.03, 3.30 |
