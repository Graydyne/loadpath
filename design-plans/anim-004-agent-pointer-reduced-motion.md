# anim-004: The agent's pointer jumps instead of gliding under reduced motion

- **Status**: DONE (2026-12-07)
- **Commit**: 9958c2e
- **Severity**: MEDIUM
- **Category**: Accessibility
- **Estimated scope**: 2 files plus a test

## Problem

When an agent acts, its pointer glides across the viewport to the new spot:
`apps/web/src/components/viewport/AgentCursor.tsx:7-8,49-58`, a 0.45 s smoothstep.

```ts
const GLIDE_S = 0.45
...
const t = g ? Math.min(1, (seconds - g.start) / GLIDE_S) : 1
current.lerpVectors(origin, target, smoothstep(t))
```

There is no `prefers-reduced-motion` check, so the pointer travels across the screen even
when the person asked for no movement. Every other moving thing in the viewport checks it:
the camera cuts (`CameraRig.tsx:47-48,155`), the motion ghost stops (`FreeMotionGhost.tsx:21`),
the deformation loop holds (`frame.ts:3-12`).

Smaller: `frame.ts:3-4` reads the media query once, at module load, so turning reduced
motion on while the app is open does not stop the deformation loop until reload.
`CameraRig.tsx` and `FreeMotionGhost.tsx` read it on each use.

## Target

- Under `prefers-reduced-motion: reduce`, the agent pointer appears at its new spot at once
  (`t = 1`). Its fade (`transition-opacity duration-200`, `AgentCursor.tsx:77`) stays.
- One shared helper, read on each use, for the three-plus places that ask:
  `export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches`
  in `apps/web/src/components/viewport/frame.ts`, used by `deformAt`, `AgentCursor`,
  `CameraRig` and `FreeMotionGhost` (delete their local copies).

## Steps

1. `frame.ts`: replace the `const reducedMotion = …matches` value with the exported function;
   `deformAt` calls `reducedMotion()`.
2. `AgentCursor.tsx`: in the glide function, `const t = g && !reducedMotion() ? Math.min(1, …) : 1`.
3. `CameraRig.tsx`, `FreeMotionGhost.tsx`: import the helper; remove the local definitions.
4. Test (`apps/web/test`, next to existing viewport tests): stub `matchMedia` to match, and
   assert `deformAt(0.4, 1, true) === 1`; then stub it not to match and assert it is below 1,
   in the same module instance (this fails today because the value was read at import).

## Boundaries

- The ripple keyframe (`styles.css:614-625`) is already shortened by the global reduced-motion rule; leave it.
- No visual change with motion allowed.

## Verification

- **Mechanical**: `pnpm --filter @loadpath/web test`, then `pnpm check`.
- **Feel check**: emulate reduced motion (DevTools Rendering), let the mock agent act twice:
  the pointer moves in one frame; its name tag still fades in. Turn emulation off without
  reloading while the deformation animates: the loop resumes.
- **Done when**: no viewport file defines its own reduced-motion query.

## Result (2026-12-07)

Done as planned. `components/viewport/frame.ts` exports `reducedMotion()` (read on each call) and
`glideAt(seconds)` (the pointer's 0.45 s smoothstep, 1 under reduced motion); `deformAt`,
`AgentCursor`, `CameraRig` and `FreeMotionGhost` use them and their local copies are gone. Test:
`apps/web/test/viewport-motion.test.ts` (failed before: `deformAt` kept looping after the setting
turned on, and the pointer had no reduced-motion path).
