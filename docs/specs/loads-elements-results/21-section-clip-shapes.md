# 21 · Section views by cylinder and sphere, on the GPU

Refines PARITY's section and clip view rows (W1-results remainder). Today: a plane clip
(`ClipSchema`: normal, at or through) drawn by shader discard (`setPartClip`) with a cap from
marching tetrahedra (`viewport/section.ts`). Effort **M**. Lane: results (parallel with 20 after
the results file split; they share no files except `packages/section`, which 20 creates: run 20's
extraction first or have 21 create it, README).

## 1. Goal and user story

- **Sam** wants to see the stress inside the wall around a bolt hole: he picks the hole and
  chooses "Cut around this hole"; a cylinder coaxial with the hole and 2 mm larger cuts the part,
  and the curved cut face shows the stress through the wall.
- **Dev** clicks the peak and chooses "Cut a ball here" to see the stress just under the surface.
- **An agent** renders `{"cmd": "results.render", "clip": {"around": "hole1", "radius":
"+2 mm"}}` or `{"clip": {"ball": "weakest", "radius": "5 mm"}}`.

## 2. Legacy vs Loadpath route

Legacy: section views are planes (sometimes a second or third plane) defined by a coordinate
system or picked plane; curved cuts need a new coordinate system and are slow to redraw because
the tool re-meshes the cut on the CPU each time.

Loadpath: the cut follows the part (a hole's axis, a peak's location), is drawn by the GPU
(fragment discard against an implicit shape, the same way the plane clip works now), and the cap
is computed once per placement by marching tetrahedra on the shape's signed-distance function.
Dragging the radius moves the cut at frame rate; the cap follows on release.

## 3. Contracts

`contracts/src/commands/results/clip.ts` (00 split), `ClipSchema` becomes a union:

```ts
export const ClipSchema = Schema.Union([
  PlaneClipSchema, // today's, unchanged JSON
  Schema.Struct({
    around: SelectorSchema, // a hole or cylinder: the axis
    radius: Schema.optionalKey(Schema.Union([LengthSchema, OffsetLengthSchema])), // "12 mm" or "+2 mm" (from the hole's radius)
    keep: Schema.optionalKey(Schema.Literals(["inside", "outside"])), // default "outside": the part away from the axis is hidden
  }),
  Schema.Struct({
    ball: Schema.Union([Vec3Schema, Schema.Literal("weakest")]),
    radius: LengthSchema,
    keep: Schema.optionalKey(Schema.Literals(["inside", "outside"])),
  }),
]).annotate({ identifier: "Clip" })
```

`OffsetLengthSchema` is a signed length with a leading + or −. `results.list {section}` accepts
the new shapes (20's cut stats then work on curved cuts: force through a cylinder is the
load through a bolt's ligament). MCP: `results_render` is at 2,452 of 2,500; the new clip forms add about 70 characters, so this
lands after study-types 00's T1 frees room there (00 §3.6), and the PR records the measurement.

## 4. Study file changes

None (view state). The report records clips used in its figures.

## 5. Mesher

None.

## 6. Solver deck

None.

## 7. Results, verdict and trust impact

None. Untrusted regions stay hatched on the cut face.

## 8. UI and rendering

- **Shader**: three.js's built-in `clippingPlanes` handle planes only (`clipping_planes_fragment`
  chunk; three r187 docs via Context7). The part material already has a custom shader
  (`setPartClip`); add a `uClip` uniform block `{kind, a, b, r, keep}` and in the fragment
  shader compute the signed distance: plane `dot(n, p) − d`, cylinder `|(p − a) − ((p − a)·â)â| − r`,
  sphere `|p − c| − r`; `discard` on the hidden side. Back faces visible through the cut are
  drawn in a flat neutral so the inside of the wall reads as inside.
- **Cap**: marching tetrahedra on the signed distance at the result mesh's nodes (generalises
  `section.ts` from a plane to any f(x)); each tet's crossing polygon is interpolated with nodal
  values, so the cap carries the stress colours. Built in a worker, on placement and on release
  of the radius drag; a 300k-node mesh takes about as long as the plane cap does today (same
  algorithm, one more subtraction per node).
- **Controls**: the clip menu gets "Around a hole…" and "Ball here"; the radius is a drag handle
  on the cut edge plus a field. Headless renderer: the same shader in `packages/viewport`, so
  `results.render` images match the app.

## 9. Verification

- **`thick-cylinder-press-fit`** (07): a cylinder clip coaxial with the bore at r = (a + b)/2:
  the cap's hoop stress equals Lamé at that radius ±3 %.
- Visual: gallery snapshots of plane, cylinder and sphere clips on the L-bracket (light and dark),
  compared by the existing image diff with its tolerance.

## 10. Tests

- `viewport/test/section-implicit.test.ts`: the cap of a unit cube cut by a sphere of radius 0.4
  at its centre has area 4π(0.4)² within 1 % at a fine mesh; plane case unchanged (old test).
- `contracts/test/commands/clip.test.ts`: old JSON decodes; new forms; `"+2 mm"` parses.
- Headless render test: the three clip kinds render without a WebGL error.

## 11. Files touched and owned

`contracts/src/commands/results/clip.ts`, `viewport/src/section.ts` (generalised; or moved to
`packages/section` by 20), the part shader chunk, the clip menu and radius handle, gallery states.

## 12. Dependencies and effort

After 00. **M**.

## 13. Open questions

None.
