# vtk-js and ParaView Glance: viewport techniques for 200k elements

Study of Kitware vtk-js (BSD-3) and ParaView Glance (BSD-3) for the Loadpath R3F viewport
(`packages/viewport`, `apps/web/src/components/viewport`). BSD allows adapting code with
attribution, but everything below is a technique to re-implement in three.js, not a port.

- Sources: shallow clones of `github.com/Kitware/vtk-js` at `e3b21f4` (2026-11-30) and
  `github.com/Kitware/glance` at `dec53fb` (2024-09-17; Glance is effectively in maintenance).
- Files read: `Rendering/Core/Mapper/ScalarColoringHelper.js`, `Common/Core/LookupTable`,
  `Common/Core/ScalarsToColors`, `Rendering/Core/ColorTransferFunction`,
  `Rendering/Core/ScalarBarActor`, `Rendering/OpenGL/HardwareSelector` (+ `Constants.js`),
  `Rendering/WebGPU/HardwareSelectionPass`, `Rendering/OpenGL/PolyDataMapper`,
  `Rendering/OpenGL/CellArrayBufferObject`, `Rendering/Misc/RemoteView`; Glance
  `src/components/controls/ColorBy`, `src/components/widgets/AnimationControls`, `src/shortcuts.js`.
- three.js API checked against current docs (Context7, `/mrdoob/three.js`):
  `WebGLRenderer.readRenderTargetPixelsAsync`, `Camera.setViewOffset`, the
  `webgl_interactive_cubes_gpu` example.

## What the viewport does today

- One non-indexed `BufferGeometry` of the result skin (`surface.ts` `buildSurfaceGeometry`):
  position, normal, bary, faceState, scalar, displacement per expanded vertex, plus a
  `sourceVertex` map. A custom `ShaderMaterial` (`part-material.ts`) does lighting, colormap lookup
  from a 256-texel `DataTexture`, exact banding with `floor(t * uBands)`, barycentric mesh lines,
  face-state overlays and deformation via `uDeform`.
- Fields are normalised to 0..1 on the CPU per plot (`apps/web/src/lib/plot.ts` `plotField`), with
  sentinels: `> 1` above range, `-1` (`EXCLUDED`) for singular regions, then re-expanded into the
  attribute (`writeSurfaceFields`).
- Picking is R3F's raycaster on every `pointermove` over that mesh (`PartMesh.tsx` `onMove`,
  `onClick`), against **undeformed** CPU positions.
- `frameloop="demand"`; `FrameDemand.tsx` keeps invalidating only while animating or an agent works.

At 200k tetrahedra the skin is roughly 40–100k triangles (120–300k expanded vertices, about
56 bytes each, so 7–17 MB of attributes). Drawing that is cheap. The costs that grow are picking,
per-plot CPU passes, and correctness gaps that only show on fine meshes.

## Techniques, in priority order

### 1. GPU picking through an ID buffer (vtk `HardwareSelector`)

**vtk-js:** renders the scene again into an offscreen buffer in passes: actor id, composite index,
then the low and high 24 bits of the cell or point id encoded as RGB (`PassTypes` ACTOR_PASS …
ID_HIGH24; the high pass is skipped when ids fit in 24 bits). It reads back a pixel or a rectangle
(`getPixelInformation`, `generateSelection` for area select) and, when nothing is under the pixel,
searches outward in growing squares up to `maxDist` so thin edges are easy to hit. It can capture
depth to return the world position. The WebGPU path does it in one pass to an `rgba32uint` target
with `depth32float`. `CellArrayBufferObject.js` notes that WebGL2 has no `gl_PrimitiveID`, so cell
picking needs the flattened (non-indexed) layout.

**Payoff at 200k:** three.js `Mesh.raycast` walks every triangle when there is no BVH: on a
100k-triangle skin that is milliseconds of main-thread work per pointer move, on top of React
event dispatch. An ID pass costs one extra draw of a 1×1 (or 9×9 for the outward search) view and
an async readback, independent of triangle count. More important, it fixes correctness: the
picking shader can reuse the part material's vertex code, so it sees the **deformed** shape the
user is looking at. Today a click on the deformed part resolves against the undeformed geometry
(see `prepomax-ux.md` rec. 1).

**In three/R3F:**

- Loadpath's geometry is already flattened, so the triangle index is `gl_VertexID / 3` in GLSL ES
  3.0: no new attribute. Write `triangle + 1` into an `RGBAIntegerFormat`/`IntType` render target
  (`0` = background) and the window depth (or view-space z) into a second channel, as the three.js
  `webgl_interactive_cubes_gpu` example does with an `Int32Array` readback.
- Picking pass: `camera.setViewOffset(w, h, x, y, 1, 1)` (or a small square for the outward
  search), `gl.setRenderTarget(pickTarget)`, render a picking scene that shares the part geometry
  with a `pickMaterial` (same `uDeform` uniform), `clearViewOffset()`, then
  `readRenderTargetPixelsAsync` so the main thread never stalls on the GPU.
- Under `frameloop="demand"` the pick is not a frame: run it imperatively from the pointer handler
  via `useThree.getState()` (`gl`, `camera`), throttled to one in flight. Only call `invalidate()`
  when the hovered face actually changes, as `PartMesh` does today through the store.
- From the triangle id: face via `triangleFace`, probe value via barycentrics recomputed on the CPU
  from the three source vertices (cheap, one triangle), world point from depth for the orbit target.
- Drop the mesh's R3F `onPointerMove`/`onClick` (or set `raycast={() => null}`) so R3F stops
  raycasting it, and handle pointer events on the canvas.
- Alternative if a pass is unwanted: `three-mesh-bvh` makes raycasts O(log n), but it still tests
  undeformed positions unless the BVH is refit per deformation scale. The ID buffer is the better fit.

### 2. Normalise in the shader, not on the CPU (vtk lookup table range as state)

**vtk-js:** the lookup table owns the range, scale (linear or log10), discretisation and the
special colours (`LookupTable`: `belowRangeColor`, `aboveRangeColor`, `nanColor`,
`useAbove/BelowRangeColor`; `ColorTransferFunction`: `discretize`, `numberOfValues`, `Scale.LOG10`).
Changing the range never touches the mesh's data array; only texture coordinates are recomputed,
and those are cached per array and parameter hash (`colorTextureCoordinatesCache`, a `WeakMap`).

**Payoff at 200k:** today each plot switch runs `plotField` (two passes over all skin vertices)
and `writeSurfaceFields` re-expands into 120–300k vertices and re-uploads. A user-defined legend
range (`prepomax-ux.md` rec. 4) or a log scale would repeat all of it on every keystroke.
With raw values in attributes and the range in uniforms, range, invert, log and band count are
uniform writes plus one `invalidate()`.

**In three/R3F:**

- Upload each field once per result as its own attribute (`aVonMises`, `aDisp`, `aSafety`,
  ~1.2 MB each at 300k vertices) or one attribute swapped per plot; keep `Float32Array`s from the
  blob loader and expand them once in `buildSurfaceGeometry` alongside position.
- Uniforms: `uMin`, `uMax`, `uInvert`, `uLog`, `uBands`. In GLSL:
  `t = (uLog > 0.5 ? log(v)/log(10.0) : v)`, normalise, invert, band.
- Keep `plotField` for what is genuinely CPU work (range from trusted vertices, ticks, markers),
  but compute the trusted min/max once per result and memoise it.
- Legend ticks and the shader must read the same range object; derive both from one
  `LegendRange` (already a branded constructor in `colormap.ts`) so they cannot disagree.

### 3. Exact colours: texel layout with below / above / NaN entries

**vtk-js:** when `interpolateScalarsBeforeMapping` is on, colours come from a texture lookup in the
fragment shader, not interpolated vertex colours, so band edges are exact iso-lines and a triangle
spanning several bands shows all of them (`ScalarColoringHelper.js`). The colour texture is
`N` in-range texels + one below-range texel + one above-range texel in the first row, and NaN in a
second row. NaN vertices get texture t ≈ 0.49 on their non-NaN neighbours so that, after
interpolation, "the NaN colour [shows] everywhere except right on the non-NaN neighbours": a
missing value never blends into a real colour.

**Where Loadpath stands:** it already samples the colormap per fragment and bands with
`floor`, so smooth and banded plots are exact. The gap is the sentinel encoding of special values:

- Excluded (singular) vertices are `-1` and trusted ones are in `[0,1]`. Across a triangle that
  touches the excluded region the interpolated value passes through `[-0.5, 0)`, which the shader
  clamps to 0 and paints with the **minimum** colour (blue). Every singular region therefore gets a
  thin rim of "lowest stress" around the hatching: a false reading right where the user looks.
- There is no below-range colour, so a user-defined range (rec. 4 in the UX doc) cannot show
  clipped-low values.

**In three/R3F:** carry validity in its own attribute (`aTrusted`, 0/1, interpolated) and test
`vTrusted < 0.999` for the hatch, independent of the value; or follow vtk and give special values
their own texel row. Add `uBelow` alongside `uAbove`. Test it at the module boundary: a headless
render of a triangle with one excluded vertex must contain no colormap-minimum pixels. The headless
renderer (`packages/viewport/src/headless/render.ts`) already takes `trusted` as its own
`Uint8Array` rather than a sentinel value, so this change also brings the browser viewport in line
with it; check its per-pixel rule while you are there.
For banding with a texture alone, a `DataTexture` of exactly `uBands` texels with `NearestFilter` is
the vtk way; Loadpath's `floor` in the shader is equivalent and keeps one texture.

### 4. Normals from screen-space derivatives under deformation

**vtk-js:** the OpenGL mapper can compute flat normals in the fragment shader from position
derivatives when the data has none (cell normals path in `PolyDataMapper`).

**Payoff:** `uDeform` moves vertices but the `normal` attribute stays undeformed, so shading is
wrong on strongly deformed or animated shapes (the bend reads flat). Because Loadpath already shades
flat (non-indexed, per-triangle normals), `normalize(cross(dFdx(vViewPos), dFdy(vViewPos)))` gives
the same result on the undeformed shape and the correct one when deformed, and the `normal`
attribute (3.6 MB at 300k vertices) can be dropped once nothing else reads it (CAD tessellations
that arrive with smooth normals would keep theirs for the pre-run view). Costs nothing per frame.

**In three/R3F:** pass the view-space deformed position as a varying (already computed as `mv`),
derive the normal in the fragment shader; keep `gl_FrontFacing` handling.

### 5. Interaction-time resolution drop (vtk `interactiveRatio`)

**vtk-js:** remote and streamed views render at a reduced ratio and quality while the user
interacts and restore full resolution when still (`RemoteView` `interactiveRatio`,
`interactiveQuality`; `RenderWindowInteractor` `desiredUpdateRate` vs still rate). vtk-js has no
geometric LOD actor; the resolution drop is its LOD.

**Payoff at 200k:** the fragment shader does lighting, a texture fetch, barycentric lines with
`fwidth` and hatching at `dpr` up to 2. On a 4K laptop panel that is the bottleneck while
orbiting, not vertex count. Dropping to `dpr = 1` during drag roughly quarters fragment work.

**In three/R3F:** R3F's `performance={{ min: 0.5 }}` with `regress()` called from OrbitControls'
`change` event, plus drei `<AdaptiveDpr pixelated />`. Verify against current R3F docs that the
restore after `performance.debounce` schedules a frame under `frameloop="demand"`; if not, call
`invalidate()` from OrbitControls' `end` event. Turn mesh lines off while regressed (`uMesh = 0`) since they
alias at low dpr anyway. Geometric LOD (decimated skins) is not worth it at this size: the skin is
the result mesh and decimating it would misplace contour values.

### 6. Scalar bar ticks and range annotations

**vtk-js:** `ScalarBarActor` generates ticks with d3 `scaleLinear().ticks(5)` and `tickFormat`
(nice numbers), swappable through `generateTicks`; it draws below-range, above-range and NaN
swatches when the lookup table uses them (`drawBelowRangeSwatch`, `drawAboveRangeSwatch`,
`drawNanAnnotation`). `ScalarsToColors.setAnnotations(values, labels)` attaches labelled values
(used for categorical data via `indexedLookup`).

**For Loadpath:** keep SolidWorks' evenly spaced 11 labels including max and min for the automatic
range (`colormap.ts` `legendTicks`), since that is what users compare against. Use nice ticks only
for a user-defined range. Represent the yield strength marker and the excluded-singular note as
annotations on one legend model, so the DOM legend (`Legend.tsx`) and the headless renderer's
legend draw from the same list instead of special-casing yield.

### 7. Animation: keep the shader approach; add frame control only for multi-step results

**vtk-js / Glance:** deformation animation is time steps of data (`AnimationControls`: play,
pause, first/last, previous/next frame, frame slider) or a CPU warp filter. PrePoMax precomputes
frames. Loadpath's `uDeform` uniform loop (`frame.ts` `deformAt`, `FrameDemand.tsx`) is already
the cheapest possible: zero uploads per frame. Two refinements:

- Probes, Max/Min callouts and singular markers should move with `deformAt(t)` (they are
  `drei/Html` at undeformed positions today). Compute their deformed position on the CPU once per
  frame for the handful of callouts; never per vertex.
- When modal or buckling results arrive (PRD H3, H4), add Glance's frame controls for mode shapes;
  each mode is another displacement attribute, so switching modes is an attribute swap, and the
  loop stays a uniform.

### 8. Data loading: typed arrays end to end, work off the main thread

**vtk-js:** `vtkDataArray` wraps typed arrays without copying and caches `computeRange`; the
OpenGL buffer objects choose an indexed layout when attributes are point-based and flatten only when
cell data or cell picking need it (`canUseIndexedVBO`), and apply a coordinate shift/scale for large
coordinates.

**For Loadpath:** blobs already arrive as typed arrays (`protocol/blobs.ts`, `scene-loader.ts`).
The remaining main-thread costs at 200k are `buildSurfaceGeometry`'s expansion loop, `plotField`,
`trianglesByFace`, and `writeEdgeDisplacement` (a string-keyed `Map` hash grid). Move the expansion
and the per-result passes into a Web Worker that returns transferable `ArrayBuffer`s, and replace
string keys with integer cell hashes. Keep the flattened layout: it is what makes barycentric mesh
lines, crisp creases and `gl_VertexID / 3` picking possible.

## Not worth porting

- vtk-js's own rendering stack, proxies or Vue widgets: R3F already covers scene, camera and events.
- Zigzag 2D colour textures for > `MAX_TEXTURE_SIZE` colours: 256 texels is plenty.
- Glance's opacity transfer-function editor: no volume rendering in scope.
