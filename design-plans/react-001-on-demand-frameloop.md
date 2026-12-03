# 001 — Render the 3D viewport on demand instead of every frame

- **Status**: TODO
- **Commit**: unavailable (no commits; working tree of 2026-12-02)
- **Severity**: HIGH
- **Category**: Performance
- **Rule**: Beyond the scan (also clears `react-doctor/r3f-no-clone-in-use-frame` at `AgentCursor.tsx:41` and `react-doctor/three-no-object-construction-in-render` at `AgentCursor.tsx:26-27`)
- **Estimated scope**: 6-7 files, ~80 lines

## Problem

`apps/web/src/components/viewport/Viewport.tsx:95` mounts the canvas without a `frameloop` prop:

    // Viewport.tsx:95 — current
    <Canvas
      orthographic
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      camera={{ position: [120, 100, 120], zoom: 4, near: -5000, far: 5000 }}
      ...

React Three Fiber's default is `frameloop="always"`: every `useFrame` subscriber runs and the scene re-renders on every display frame for as long as the tab is open (R3F `loop.ts`: `update()` returns 1 in `'always'` mode, so the rAF loop never stops). Four subscribers run every frame:

- `Triad.tsx:18` (`TriadDriver`) runs `querySelectorAll("line")` / `("text")` and 15 `setAttribute` calls **per frame**. Measured in Chrome after the agent demo finished, with the scene idle: **~1,785 attribute mutations per second** on the triad SVG (MutationObserver over 1 s).
- `PartMesh.tsx:132` writes `uTime`/`uDeform` every frame. `uTime` drives the agent-highlight pulse in the shader (`packages/viewport/src/three/part-material.ts:113`, `sin(uTime * 4.0)`, only when a face is in agent state).
- `Edges.tsx:48` writes the edge deformation every frame.
- `AgentCursor.tsx:29` lerps the cursor and allocates every frame:

      // AgentCursor.tsx:26-27, 41 — current
      const glide = useRef({ seq: -1, start: 0, origin: new Vector3() })   // new Vector3 every render
      const target = new Vector3(...at)                                    // new Vector3 every render
      ...
      from.current = g.position.clone()                                    // allocation every frame

User impact: a desktop FEA tool sits open for hours. Continuous WebGL rendering of a static part keeps the GPU awake and drains laptop batteries for no visible change.

## Target

On-demand rendering (R3F docs, "Scaling performance › On-demand rendering"): `<Canvas frameloop="demand">`. Frames render when React props change. drei's `OrbitControls` already calls `invalidate()` on change. Anything that mutates the scene outside React must call `invalidate()`. Continuous animation (deformation loop, agent glide/pulse) keeps requesting frames only while it is active.

    // Viewport.tsx — target
    <Canvas frameloop="demand" orthographic dpr={[1, 2]} ...>
      ...
      <FrameDemand active={looping || agentWorking} />

    // viewport/FrameDemand.tsx — new, 10 lines
    import { useFrame } from "@react-three/fiber"
    /** While active, request the next frame from inside the loop (R3F: invalidate() inside useFrame asks for one more). */
    export function FrameDemand({ active }: { active: boolean }) {
      useFrame((s) => {
        if (active) s.invalidate()
      })
      return null
    }

Starting the loop when `active` flips true needs one prop change. Because `active` is a prop, React re-renders `FrameDemand` and R3F renders one frame, which enters `useFrame`, which keeps invalidating.

AgentCursor, per the canonical recipe (reuse a scratch object instead of cloning; construct mutable objects in a stable initializer):

    // AgentCursor.tsx — target
    const target = useMemo(() => new Vector3(...at), [at[0], at[1], at[2]])
    const glide = useRef<{ seq: number; start: number; origin: Vector3 } | null>(null)
    const from = useRef(new Vector3())
    const hasFrom = useRef(false)
    useFrame((s) => {
      const g = group.current
      if (!g) return
      if (!glide.current || glide.current.seq !== focus.seq) {
        const origin = glide.current?.origin ?? new Vector3()      // allocated once
        origin.copy(hasFrom.current ? from.current : target)
        glide.current = { seq: focus.seq, start: s.clock.elapsedTime, origin }
      }
      const t = Math.min(1, (s.clock.elapsedTime - glide.current.start) / GLIDE_S)
      g.position.lerpVectors(glide.current.origin, target, smoothstep(t))
      from.current.copy(g.position)
      hasFrom.current = true
      if (t < 1) s.invalidate()                                     // finish the glide under demand
    })

## Repo conventions to follow

- Imperative store subscriptions inside effects, not React state, for per-frame work. Exemplar: `PartMesh.tsx:115-129` (`dirty` ref set from `useUi.subscribe`).
- Comments are one line and say why.

## Steps

1. `Viewport.tsx:95`: add `frameloop="demand"`. Add `<FrameDemand active={looping || agentWorking} />` inside the Canvas. `looping` and `agentWorking` already exist in this component (lines 77, 43).
2. Create `apps/web/src/components/viewport/FrameDemand.tsx` with the code above.
3. `CameraRig.tsx`: the rig mutates the camera inside a store subscription (lines 32-63), which React does not see. Get `invalidate` via `const invalidate = useThree((s) => s.invalidate)` and call `invalidate()` at the end of `place(...)`. Add `invalidate` to the effect deps.
4. `PartMesh.tsx:115-129`: the `mark` callback sets `dirty.current = true` from store subscriptions. Under demand nothing would draw it. Get `invalidate` from `useThree` and call it inside `mark` (and in the session subscription branch). Do the same in every PartMesh `useEffect` that writes uniforms or attributes (lines 92-112: palette, colormap, display, surface fields): call `invalidate()` after the write.
5. `Edges.tsx:41-46`: after `setEdgeColor` and `writeEdgeDisplacement`, call `invalidate()` (from `useThree`).
6. `Triad.tsx`: `TriadDriver` keeps working under demand, since it only runs when a frame renders. Hoist `querySelectorAll` out of the frame: cache the `line`/`text` NodeLists in a ref on first run. No behaviour change.
7. `AgentCursor.tsx`: apply the target above.
8. Theme switch: `Viewport.tsx:61` recomputes `colors` with `useMemo` on `theme`. Those flow as props into `PartMesh`/`Edges`/`Glyphs`, so step 4/5 effects invalidate. Verify the viewcube (`GizmoViewcube` props) also repaints on theme change. If not, render `<Canvas key={theme}>` is NOT acceptable (it remounts the scene). Instead call `invalidate()` from a `useEffect` on `theme` inside a tiny child of Canvas.
9. Remove unrelated churn and re-read the diff.

## Boundaries

- Do NOT change the deformation maths (`frame.ts`), shaders, or picking.
- Do NOT add dependencies.
- Keep `prefers-reduced-motion` behaviour: `deformAt` already returns the static value when reduced motion is on. `looping` may still request frames; that is harmless.
- STOP if `Viewport.tsx` already sets `frameloop`, or if a new `useFrame` consumer exists that is not listed above. Report it.

## Verification

- **Mechanical**: `npx react-doctor@latest --scope changed` shows no `r3f-no-clone-in-use-frame` / `three-no-object-construction-in-render` for `AgentCursor.tsx`, and the score does not drop. Then `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test`.
- **Behavior check** (`pnpm --filter @loadpath/web dev`, open `/?demo=agent`, let it finish):
  1. Idle: in DevTools console, run the MutationObserver snippet on the triad SVG (`[...document.querySelectorAll('main svg')].find(s => s.querySelectorAll('text').length === 3)`) for 1 s. Expect **0** mutations (was ~1,785).
  2. Orbit, pan and zoom with the mouse: smooth, and the triad follows.
  3. Press `F`, number keys for standard views, and "Show the weakest spot" in the verdict: camera moves and the scene repaints.
  4. Hover faces in a PropertyManager: highlight follows the pointer. Click to pick: selection colour appears at once.
  5. Results tab → Animate on: deformation loops smoothly. Off: stops, and rendering stops (repeat step 1).
  6. Replay the agent session (title bar menu): the cursor glides and the agent faces pulse while "Claude working", then the scene goes idle.
  7. Toggle the theme: part, edges, grid and viewcube recolour immediately.
  8. Performance panel, 5 s idle recording: no recurring "Animation Frame Fired" from R3F.
- **Done when**: the idle mutation count is 0, every interaction above repaints, the checks pass and the AgentCursor diagnostics are gone.
