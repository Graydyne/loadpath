# 011 — Measure, then accelerate the part's pointer picking with a BVH

- **Status**: DONE (adapted: idle-time tree build; numbers in README.md)
- **Commit**: 9958c2e plus the uncommitted working tree of 2026-12-07 (other agents were editing; line numbers are from the working tree)
- **Severity**: MEDIUM (HIGH if step 1 shows frames over budget on a real result)
- **Category**: Performance
- **Rule**: Beyond the scan
- **Estimated scope**: 1 dependency made direct, `components/viewport/PartMesh.tsx` (~15 lines), 1 new test

## Problem

`PartMesh` has `onPointerMove`, `onPointerOut` and `onClick` (`PartMesh.tsx:323-332`). React Three Fiber raycasts every object with pointer handlers on each pointer move (r3f v9 docs, "How it works", Pointer Events: "Every object with `onPointer` props will be added to the array of objects checked … by the raycaster"). three.js's `Mesh.raycast` tests every triangle after the bounding-sphere check, so each mouse move over the part costs O(triangles):

    // apps/web/src/components/viewport/PartMesh.tsx:202-219 — current
    const raycast = useMemo<Mesh["raycast"] | undefined>(
      () =>
        picker
          ? function (this: Mesh, ray, hits) {
              picker.matrixWorld.copy(this.matrixWorld)
              const from = hits.length
              Mesh.prototype.raycast.call(picker, ray, hits)
              for (let i = from; i < hits.length; i++) {
                const h = hits[i]
                if (h) h.object = this
              }
            }
          : undefined,
      [picker],
    )
    useEffect(() => {
      if (mesh.current) mesh.current.raycast = raycast ?? Mesh.prototype.raycast
    }, [raycast])

The drawn surface is the CAD tessellation in setup and the solver's skin (each quadratic triangle split into four, `docs/ARCHITECTURE.md` "Adapters") over a result, which for a fine mesh on a real part is hundreds of thousands of triangles. Hover drives the face highlight and the hover label, so this is the hottest interaction in the app. Nothing accelerates it: `grep -rn "bvh" apps/web/src packages/viewport/src` finds nothing. `three-mesh-bvh@0.8.3` is already installed as a dependency of drei.

Whether this matters depends on triangle counts this audit could not measure statically. Hence the gate in step 1.

Two constraints for the fix:

- Picking maps `e.faceIndex` through `built.triangleFace` (`PartMesh.tsx:247`, `face-picks.ts:41`). A default `MeshBVH` **rearranges the index buffer** (three-mesh-bvh 0.8.3 README, constructor: "The geometry's index attribute array is modified in order to build the bounds tree unless `indirect` is set to `true`"), which would break that mapping. Use `indirect: true`.
- Do **not** wrap the scene in drei's `<Bvh>`: it assigns `acceleratedRaycast` to the meshes under it, overwriting `PartMesh`'s own `raycast` for the deformed shape (the effect above). And Select Other and the click cycle need **every** hit (`e.intersections`, `FacePicker.tsx`), so `firstHitOnly` is not an option.

## Target

    // PartMesh.tsx — target
    import { acceleratedRaycast, MeshBVH } from "three-mesh-bvh"

    /** A bounds tree for picking that leaves the index (and so triangle → face) as it is. */
    const withBvh = (g: BufferGeometry) => {
      g.boundsTree = new MeshBVH(g, { indirect: true })
      return g
    }

    // replaces `const built = useMemo(() => buildSurfaceGeometry(surface), [surface])` (line 99):
    const built = useMemo(() => {
      const b = buildSurfaceGeometry(surface)
      withBvh(b.geometry)
      return b
    }, [surface])

    // in the `picker` memo, before `return new Mesh(g)`:
    withBvh(g)

    // in the raycast function and the effect, replace Mesh.prototype.raycast with acceleratedRaycast:
    acceleratedRaycast.call(picker, ray, hits)
    …
    if (mesh.current) mesh.current.raycast = raycast ?? acceleratedRaycast

    // disposal: in the existing cleanups, before geometry.dispose():
    built.geometry.disposeBoundsTree?.()   // or: built.geometry.boundsTree = undefined

Check the exact `MeshBVH` option and `disposeBoundsTree` names against three-mesh-bvh 0.8.3 with Context7 (`/gkjohnson/three-mesh-bvh`) before writing them.

## Repo conventions to follow

- Dependencies are added with `pnpm --filter @loadpath/web add three-mesh-bvh@0.8.3` (the version drei already resolves, so the lockfile gains no second copy). `docs/ARCHITECTURE.md` "Ground rules".
- three.js objects owned by a component are created in `useMemo` and disposed in an effect cleanup (`PartMesh.tsx:107`, `Glyphs.tsx:165-173`).
- Tests at the module boundary with real geometry: `test/viewport-scene.test.ts` builds surfaces from the mock bracket.
- `test/bundle.test.ts` checks the web bundle holds nothing Node-only; three-mesh-bvh is browser code.

## Steps

1. **Measure (gate).** Run `loadpath serve --web`, open the largest example (`examples/robot-arm-link.step`), set it up, set the mesh to fine (`mesh.set fine`) and run. In Chrome DevTools Performance, record 3 s of moving the pointer across the result. Note the pointer-move task durations and the triangle count (`renderer.info.render.triangles`, or the result skin's index length / 3). If the 95th-percentile pointer-move task is under 4 ms, set this plan's Status to `WONTFIX (measured <n> ms at <t> triangles)` in `plans/README.md` and stop.
2. Write the failing equivalence test `apps/web/test/bvh-picking.test.ts`: build the mock bracket's surface geometry the way `PartMesh` does (`buildSurfaceGeometry` from `@loadpath/viewport/three`), make two meshes on it, one with `Mesh.prototype.raycast` and one with a BVH (`indirect: true`) and `acceleratedRaycast`. Cast 200 seeded rays through the bounding box from random directions (fixed seed) and assert, per ray, the same list of `{ faceIndex, distance (to 1e-6) }` sorted by distance. Also assert `geometry.index` is unchanged (same array contents) after building the BVH. It fails until the dependency is added.
3. Add the dependency (see conventions). Run the test; it must pass. If it does not (indirect mode reports BVH-order indices), stop and report: the fix then needs `resolveTriangleIndex`, which is a design change.
4. Edit `PartMesh.tsx` as in Target.
5. Run `test/bvh-picking.test.ts`, `test/view-picking.test.ts`, `test/click-cycle.test.ts`, `test/viewport-scene.test.ts`, `test/bundle.test.ts`, then `pnpm check`.

## Boundaries

- Do NOT use drei's `<Bvh>` or `firstHitOnly` (see Problem).
- Do NOT touch `FacePicker`, `face-picks.ts`, the shader or `buildSurfaceGeometry`.
- Do NOT add a BVH to glyphs, edges or the section cap (they have `raycast={() => null}` or few triangles).
- STOP after step 1 if the measurement is under budget.

## Verification

- **Mechanical**: step 5 passes; `pnpm check` is green; `npx react-doctor@latest --scope changed` does not lower the score.
- **Behavior check**: repeat step 1's recording on the same result: the pointer-move tasks drop (record before and after numbers in `plans/README.md`). Hover still highlights the face under the pointer; click selects it; a second click at the same spot reaches the face behind (Select Other); right-click menu lists every face under the pointer; Probe on a deformed result reads the spot under the pointer (compare with the value before the change at the same spot).
- **Done when**: the equivalence test passes, the before/after numbers are recorded, and every picking behaviour above is unchanged.
