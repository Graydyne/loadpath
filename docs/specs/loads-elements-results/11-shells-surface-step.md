# 11 · Shells from surface STEP files (SB-1)

Refines PARITY SB-1 (W5-shells). Effort **L**. Lane: elements, after 10.

## 1. Goal and user story

- **Lena** exports her enclosure as a surface model (the CAD's mid-surfaces, no solids). Today
  Loadpath refuses it ("no solid"). After this, the import says "Surfaces, no solid: modelled as
  shells. How thick?", she types 2 mm, and runs.
- **An agent** imports a surface STEP; `study.check` reports `ShellThicknessMissing` with the fix
  `{"cmd": "shell.set", "target": "all", "thickness": "2 mm"}`.

## 2. Legacy vs Loadpath route

Legacy: import surfaces, create a "shell definition" per surface with thickness, choose element
formulation and integration points, choose top/middle/bottom offset, then pick result layers
(top, bottom, membrane, bending) in a menu; supports on a shell edge need separate rotation dofs
the user must understand.

Loadpath:

- **Surfaces mean shells.** A STEP with faces and no closed solid is a shell model; the only
  question is thickness, asked once (one value for all, or per face group).
- **One element choice, made by benchmark, not by the user** (see 6): S8R on quad-dominant
  meshes, S6 where Gmsh leaves triangles.
- **Results say "top", "bottom" and "worst of both"**, where top is the side the face's normal
  points to, shown in the viewport as an arrow on hover; the default view is the worst of the two
  surfaces (what a person checks against yield).
- **Supports on edges and faces** keep their meaning: a fixed edge holds rotations too; `pinned`
  on an edge holds translations only (a hinge); symmetry (08) holds in-plane rotations. Said in
  the panel in those words.

## 3. Contracts

`contracts/src/commands/shell.ts`:

```ts
export const ShellSetSchema = Schema.Struct({
  cmd: Schema.Literal("shell.set"),
  target: Schema.Union([Schema.Literal("all"), SelectorSchema]),
  thickness: LengthSchema,
  /** Where the CAD surface sits in the wall. Surface models are usually mid-surfaces. */
  surface: Schema.optionalKey(Schema.Literals(["mid", "top", "bottom"])), // default "mid"
  name: OptionalName,
}).annotate({ description: "Thickness of shell faces. Later items win where targets overlap." })
```

Item kind `shell` (declared in 00). Problems: `ShellThicknessMissing` (error: faces with no
thickness), `ShellNotThin` (warning: thickness > 1/5 of the face's smallest span, "a shell is a
poor model here"). Selectors: shell edges get `edge.*` selectors (a face selector for a solid's
side face becomes an edge selector on a shell; 10 maps them). `results.probe` and
`results.list` gain `layer: "top" | "bottom" | "worst"` (default worst) for shell nodes; omitted
for solids.

MCP: `shell.set` adds its name to `study_apply`'s command enum (about 15 characters, 00 §3.6); `layer` is one enum in
`results_list`'s and `results_probe`'s schemas (about 40 characters each, inside their
allowances: measure in the PR).

## 4. Study file changes

v4 (10). `shell` items stored as commands.

## 5. Mesher

`mesher-gmsh/python/mesh_shell.py` (new; `mesh_step.py` stays solid-only):

- Import with OCC; `common.py`'s `close_shells` must **not** try to make a solid when 10 says shell.
- Mesh 2D only: `Mesh.RecombineAll = 1`, `Mesh.Algorithm = 8` (Frontal-Delaunay for quads),
  `Mesh.RecombinationAlgorithm = 1` (Blossom), then `Mesh.ElementOrder = 2` with
  `Mesh.SecondOrderIncomplete = 1` so quads get 8 nodes (S8R) and leftover triangles 6 (S6).
  Options checked against the Gmsh reference manual (Context7, /sasobadovinac/gmsh).
- Shared edges between faces must be conforming (`occ.fragment` of all faces before meshing),
  else separate faces are unconnected: the same rule as solids.
- Normals: oriented consistently per connected sheet (flip faces whose normal disagrees with a
  neighbour across a shared edge); a non-orientable surface (a Möbius strip) fails with
  `MidSurfaceFailed`'s sibling message "faces cannot all face one way".
- Size: target edge length from the same size rules as solids, capped at 3 × thickness below
  which shells gain nothing.
- Output: nodes, elements by type, per-node normal, per-element face id and thickness.

## 6. Solver deck

`*SHELL SECTION` (reader `shellsections.f`: `MATERIAL=`, `ELSET=`, `OFFSET=`, `ORIENTATION=`,
`NODAL THICKNESS`, `COMPOSITE`). One element set per distinct thickness. ccx expands shell
elements into 20-node bricks (C3D20R) internally (`gen3delem.f`, "generates three-dimensional
elements … for plate and shell elements") and connects them to solids, springs and masses sharing
a node (`gen3dconnect.f`). For `surface: "top"`, `OFFSET=-0.5`; for "bottom", `OFFSET=0.5`
(offset in units of thickness along the normal).

```
*NODE
1, 0., 0., 0.
…
*ELEMENT, TYPE=S8R, ELSET=SH1
1, 1, 2, 3, 4, 5, 6, 7, 8
*ELEMENT, TYPE=S6, ELSET=SH1
900, 30, 31, 32, 33, 34, 35
*MATERIAL, NAME=MAT
*ELASTIC
69000., 0.33
*SHELL SECTION, ELSET=SH1, MATERIAL=MAT
2.
*BOUNDARY
EDGE_FIXED, 1, 6, 0.
*STEP
*STATIC, SOLVER=PASTIX
*DLOAD
SH1_P, P, 0.01
*NODE FILE, OUTPUT=3D
U
*EL FILE, OUTPUT=3D
S
*END STEP
```

`OUTPUT=3D` writes the expanded mesh, which gives true top and bottom stresses (the expanded
brick's outer integration-point layers); the reader maps expanded nodes back to shell nodes and
layers (ccx's expanded node numbering is documented in `gen3delem.f`; a test pins it).

Element choice: S8R (8-node, reduced integration, expanded to C3D20R) is the default. S6 fills
triangles. Linear S3/S4 are not used: their expanded C3D6/C3D8 bricks lock in bending. Which of
S8R or S6 is better as the **main** element (quad recombination sometimes fails or gives poor
quads) is decided by section 9's benchmark table before merge; the choice lives in one constant.

Loads: pressure on a shell face is `*DLOAD … P` on the element set (positive along the shell
normal, which the panel's "into the face" direction maps to). Forces on edges are distributed by
the edge's ∫Nᵢ ds weights (00's `face-weights.ts` with a 1D rule). Gravity and centrifugal act on
`EALL`, which includes shells.

Rotations: expanded shell nodes have rotational dofs 4–6 in `*BOUNDARY` (manual on shell
elements). `fixed` on a shell edge writes 1–6; `pinned` 1–3; `symmetry` (08) the normal
translation and the two in-plane rotations.

## 7. Results, verdict and trust impact

- Stress fields gain the layer dimension; the verdict uses the worst layer.
- Singularity check: a shell's free edge and fixed edge are both treated as edges (same rules);
  re-entrant corners in the surface (an L-shaped sheet's inside corner) are singular, as in solids.
- `ShellNotThin` warning appears in the verdict's notes.
- Equilibrium: unchanged (forces and reactions in global x, y, z; reaction moments from shell
  rotations included in 01's moment).

## 8. UI

A "Shells" row in setup with the thickness and a face-coloured map of thicknesses when more than
one. Viewport: shell faces drawn at their thickness offset (both sides, so the part looks right),
a thin edge line at the free edges. Results: a Top · Bottom · Worst segmented control in the
result bar, shown only for shell models.

## 9. Verification

Element choice and accuracy, standard shell problems (MacNeal and Harder, "A proposed standard
set of problems to test finite element accuracy", _Finite Elements in Analysis and Design_ 1,
1985, public paper; not NAFEMS):

- **`scordelis-lo-roof`**: cylinder R = 25, L = 50, t = 0.25, 40° half angle, E = 4.32e8, ν = 0,
  gravity 90 per area, diaphragm ends: midside free-edge vertical displacement 0.3024 (in the
  paper's consistent units; scaled to mm and MPa in the case). ±2 %.
- **`pinched-hemisphere`**: R = 10, t = 0.04, 18° hole, E = 6.825e7, ν = 0.3, ±1 loads: 0.094 at
  the load. ±3 %.
- **`plate-ssss-pressure`**: square plate, simply supported, uniform pressure: w = 0.00406 qa⁴/D,
  Mx max = 0.0479 qa² (Timoshenko and Woinowsky-Krieger, _Theory of Plates and Shells_, table 8).
  ±1 %, ±2 %.
- **`plate-shell-vs-solid`**: a 2 mm plate with a hole, shell vs solid, peak stress within 5 %,
  away-from-hole stress within 2 %: pins 10's error estimate.

Each run with S8R-dominant and S6-only meshes; the table in `benchmarks/REPORT.md` decides the
default element.

## 10. Tests

- `mesher-gmsh/test/mesh-shell.test.ts`: element types, normals consistent, conforming edges.
- `solver-calculix/test/shell-expansion.test.ts`: the expanded-node mapping on a two-element deck.
- Server: surface STEP to verdict; `ShellThicknessMissing` blocks run; `layer` in `results.list`.
- Gallery: shells row, thickness map, layer control.

## 11. Files touched and owned

`mesher-gmsh/python/mesh_shell.py` and wrapper, `contracts/src/commands/shell.ts`,
`study/src/kinds/items/shell.ts`, `solver-calculix/src/parts/shells.ts`,
`solver-calculix/src/frd-shell.ts` (expanded mapping), `server/src/pipeline/request/shell.ts`,
`web/src/components/setup/ShellRow.tsx`, the layer control, `benchmarks/cases/scordelis-lo-roof/`
and the other three. The `layer` enum in `contracts/src/commands/results/probe.ts` and `list.ts`
(00 split): a two-line change, sequence with 20 (README).

## 12. Dependencies and effort

After 00 and 10. **L**.

## 13. Open questions

1. Per-face thickness from the STEP (some CAD exports carry it as a property): read it when
   present? It is not standard AP242 data in every exporter; proposed: no, ask.
