# FreeCAD FEM as an exemplar for the CalculiX adapter

FreeCAD's FEM workbench (LGPL, Python) drives the same solver we do. It is the most widely used
open CalculiX front end, so its deck writer, ccx runner and result readers show which CalculiX
idioms survive real users. We borrow approaches, never code.

Studied (FreeCAD `main`, `src/Mod/Fem`, December 2026): `femsolver/calculix/writer.py` and the
`write_constraint_*` / `write_femelement_*` / `write_step_*` modules, `femtools/ccxtools.py`,
`femsolver/calculix/calculixtools.py`, `femmesh/meshtools.py` (load distribution),
`femmesh/gmshtools.py`, `feminout/importCcxFrdResults.py`, `feminout/importCcxDatResults.py`,
`femexamples/` and `femtest/` (`app/test_ccxtools.py`, `data/calculix/`).

Verdicts: **keep ours** (ours is as good or better), **adopt theirs** (we changed to their
approach), **bug in ours** (FreeCAD's approach, or reading it, exposed a defect we have now fixed,
test first).

## Summary

| Area                     | FreeCAD                                                                                       | Loadpath                                                                                 | Verdict                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Fixed                    | `*BOUNDARY` set,1 / ,2 / ,3 (,4-6 on shells and beams)                                        | Same, per node                                                                           | Keep ours                                                             |
| Sliding                  | `*BOUNDARY` on global dofs, or `*TRANSFORM, TYPE=R` + local dof                               | `*EQUATION` n·u = 0, any normal                                                          | Keep ours                                                             |
| Pinned on a cylinder     | `*TRANSFORM, TYPE=C` + local `*BOUNDARY`                                                      | `*EQUATION` per node in reduced row echelon form                                         | Keep ours                                                             |
| Force on faces           | Nodal loads from **CAD** area, flat-triangle node shares                                      | Exact isoparametric ∫N dA, scaled by **mesh** area                                       | Keep ours                                                             |
| Pressure                 | `*DLOAD Pn`                                                                                   | Was `*DLOAD Pn`; now exact consistent `*CLOAD`                                           | Bug in ours (fixed)                                                   |
| Gravity                  | `*DLOAD GRAV`                                                                                 | `*DLOAD GRAV` + ccx's own 4-point rule for the equivalent                                | Keep ours                                                             |
| Bearing                  | Not offered                                                                                   | Cosine contact pressure                                                                  | Bug in ours (fixed: partial holes, axial part)                        |
| Remote force/moment      | `*RIGID BODY` with REF/ROT nodes                                                              | Distributing forces (`*DISTRIBUTING COUPLING` maths) as `*CLOAD`                         | Keep ours                                                             |
| ccx errors               | Exit code or any stderr; then scan for "no material", "nonpositive jacobian" with element ids | Was: any `*ERROR`, "singular"                                                            | Adopt theirs (element ids, location)                                  |
| ccx warnings             | Ignored                                                                                       | Was: ignored                                                                             | Bug in ours (fixed: skipped cards fail, others surfaced)              |
| .frd reader              | Fixed columns, `NAN(IND)` sanitised, multi-step aware                                         | Fixed columns, required DISP and STRESS for every node                                   | Adopt theirs (NaN spellings); bug in ours (NaN reported as "missing") |
| .dat reader              | Eigenvalues only                                                                              | Reaction totals, nodal RF, integration point stresses                                    | Bug in ours (missing or NaN stresses read as 0)                       |
| Output requests          | `*NODE FILE` U, `*EL FILE` S, E, `*NODE PRINT TOTALS=ONLY` RF                                 | U, S to .frd; RF per node and totals, S per integration point to .dat                    | Keep ours                                                             |
| Solver options           | User picks; default lets ccx choose (PARDISO if linked)                                       | Chosen from problem size (SPOOLES, ITERATIVE SCALING)                                    | Keep ours                                                             |
| Threads                  | `OMP_NUM_THREADS`                                                                             | `OMP_NUM_THREADS` and `CCX_NPROC_*`                                                      | Keep ours                                                             |
| Number format            | `{:.13G}` into F20 fields                                                                     | `toExponential(11)` (≤ 19 chars)                                                         | Keep ours                                                             |
| Units                    | mm, N, t, s; MPa; t/mm³; mm/s²                                                                | Same system                                                                              | Keep ours                                                             |
| Mesh (Gmsh)              | `.geo` file, curved second order, optional HighOrderOptimize                                  | Python API, curved second order, HighOrderOptimize 1, Delaunay                           | Keep ours                                                             |
| Inverted curved elements | Found only when ccx fails                                                                     | Gmsh minSICN (curvature aware) refused by the server before ccx; ccx failure now located | Keep ours, adopt their post-solve report                              |
| Contact / tie (H5)       | `*TIE` with POSITION TOLERANCE; `*CONTACT PAIR` with penalty                                  | Not yet (conformal fragment only)                                                        | Plan below                                                            |
| Shells and beams (H6)    | `*SHELL SECTION`, `*BEAM SECTION`, `OUTPUT=2d/3d`, rotational dofs                            | Not yet                                                                                  | Plan below                                                            |

## Supports

### Fixed

FreeCAD writes the node set and `*BOUNDARY set,1` … `,3`. When a model mixes solids with shells
or beams it splits the set into solid nodes (dofs 1-3) and shell/beam nodes (dofs 1-6), because
ccx expands shells and beams into 3D elements with rotational dofs at the original nodes.

Ours writes `node, dof, dof, 0` for every node, after merging all supports on the node. Same
result for solids. **Keep ours.** For H6, copy their split: a fixed shell edge must hold rotations
4-6 too, or a "fixed" shell edge is a hinge.

### Sliding (displacement normal to a face)

FreeCAD's displacement constraint only fixes global x, y, z components. A sliding support on a
face that is not axis-aligned needs a separate `*TRANSFORM, TYPE=R` object on the same faces,
which the user must add by hand; a node can have only one transform, so two sliding faces meeting
at an edge with different normals cannot both be expressed.

Ours writes one `*EQUATION` per constraint row, n·u = 0, for any normal; rows of all supports on a
node are reduced together to row echelon form with complete pivoting (coefficients of order one,
distinct dependent dofs, never a near-zero pivot). Two sliding faces meeting at an edge, or a
sliding face meeting a pinned hole, just add rows. **Keep ours.**

### Pinned on a cylinder (`*TRANSFORM, TYPE=C`)

FreeCAD writes `*TRANSFORM, NSET=…, TYPE=C` with two points on the axis, then a displacement
constraint on the same nodes whose x, y, z are read in the cylindrical system (radial,
tangential, axial). That is the standard ccx idiom and it is compact, but:

- A node on the axis has no radial direction; ccx fails on it (the user must keep the transform
  off such nodes).
- One transform per node: a pinned hole whose edge touches a fixed or sliding face conflicts.
- `*NODE PRINT` RF comes out in the local system, so reaction totals of a transformed set are not
  global forces.
- ccx warns "SPCs or MPCs have been defined before the definition of a transformation" when the
  cards are out of order; FreeCAD orders its writer to avoid it.

Ours writes radial and axial rows as `*EQUATION`s in global dofs (only the axial row for a node on
the axis), merged with any other support on the node, and reads RF in global axes. The
support-rank check sees the free rotation about the pin axis before ccx runs. **Keep ours.**

## Loads

### Force on faces

FreeCAD (`meshtools.get_force_obj_face_nodeload_table`) divides the force by the **CAD** face area
and gives each 6-node triangle's midside nodes a third of the **flat** sub-triangle area and its
corners zero. Its own comments say this is exact only for straight-sided faces; it prints a
warning when the node loads miss the requested force by more than 1% ("the reason could be simply
a circle area").

Ours integrates ∫N_i dA over the curved isoparametric face with a degree-5 rule and divides by the
same mesh area, so the nodal loads sum to the requested force exactly on curved faces. **Keep
ours.**

### Pressure

FreeCAD writes `*DLOAD elem, Pn, p` and lets ccx integrate it. We did the same, and also computed
the exact consistent nodal equivalent to subtract from RF at supported nodes (ccx's RF is the
internal force, so a load on a supported node must be removed to get the reaction).

**Bug in ours.** ccx integrates a face load with a lower-order rule than the degree-4 integrand of
a curved 6-node face needs. Its resultant is right, but its split among the face's nodes is not
the exact one. Where a pressure face shares nodes with a support, the reaction came out as RF
minus forces ccx never applied: on a single curved element the reaction missed the applied
pressure by 0.8% of it (sideways). Now every pressure is written as `*CLOAD` from our exact
integration, the same forces the reactions are corrected with. For a linear static step a
pressure is not a follower load, so nothing is lost. Test:
`packages/solver-calculix/test/curved-faces.test.ts` ("reports reactions that balance a pressure
on a curved face whose nodes are supported").

### Gravity

Both write `*DLOAD EALL, GRAV, |g|, direction` in mm/s² with density in t/mm³. Our equivalent
nodal forces use ccx's own 4-point rule, so they match what ccx applies to the digit (checked on a
curved element). **Keep ours.**

### Bearing

FreeCAD has no bearing load (users fake it with pressure on a face split in half). Not an
exemplar here, but reading their load tables made us test ours on partial faces.

**Bug in ours, two parts:**

1. The cosine pressure was scaled only so its component **along** the load matched. On a whole
   hole the sideways component was 0.06% (mesh asymmetry); on part of a hole (a half-bore, a slot
   end, a hook throat, or one of the two faces a STEP cylinder is often split into) it was large:
   a 1000 N load at 45° on a half hole applied (862, 0, -552) N, and the solve still passed the
   equilibrium check, because the check balances against what was applied. Now the pressure is
   p = max(0, r·a) with `a` solved for (Newton's method on the convex function whose gradient is
   the resultant), so the resultant equals the requested force to 1e-10 on whole and partial
   holes. When the faces cannot carry the load by contact pressure (they face away, or the
   pressure would have to be centred more than 45° off the load, where it piles up at the face
   edge at 2-8× the whole-hole peak) the solve is refused with `BadRequest` and a fix ("select
   the whole hole").
2. A force with a component along the hole axis had that component silently dropped. Now refused
   (`BadRequest`, above 0.01% of the force).

Tests: `curved-faces.test.ts` ("bearing on part of a hole", "refuses a bearing force with a
component along the hole axis").

### Remote force and moment

FreeCAD's rigid body constraint writes two extra nodes and `*RIGID BODY, NSET=…, REF NODE=…, ROT
NODE=…`, then `*CLOAD` or `*BOUNDARY` on them. A rigid body makes the loaded face rigid, which
stiffens the part and raises stress at the face edge; it is the right model only for a stiff
attached part.

Ours spreads the force and moment over the face nodes as a distributing coupling does
(f_i = w_i (F/W + α × r_i), w_i = ∫N_i dA, α from the polar weight tensor), as `*CLOAD`: no
stiffening, and Σf and Σr × f are exact. **Keep ours.** If a "rigid" option is added later,
FreeCAD's two-node `*RIGID BODY` is the idiom to use; print U of the REF and ROT nodes as they do.

## Running ccx and reading its log

FreeCAD treats a non-zero exit code **or any stderr output** as failure, then scans stdout for two
known problems and lists the elements: `*ERROR in calinput: no material was assigned` and
`*ERROR in e_c3d: nonpositive jacobian … determinant in element N`. Warnings are not inspected.

We tested what ccx 2.24 does with problems our pipeline could hit:

| Problem                                   | ccx exit code | ccx output                                                                              |
| ----------------------------------------- | ------------- | --------------------------------------------------------------------------------------- |
| A card it cannot read (`*BOUNDRY`)        | **0**         | `*WARNING in calinput. Card image cannot be interpreted`, card skipped, solve continues |
| An unknown parameter (`*STATIC, SOLVR=…`) | **0**         | `*WARNING reading *STATIC: parameter not recognized`, parameter ignored                 |
| Folded C3D10                              | 201           | `*ERROR in e_c3d: nonpositive jacobian` / `determinant in element N`                    |
| Zero dependent coefficient in `*EQUATION` | 255           | nothing                                                                                 |

The first two are silent model changes: a skipped support or load card still produces results.
**Bug in ours:** we only looked for `*ERROR`. Now `src/log.ts` (`diagnoseLog`) reads the log into a
typed diagnosis, in this order:

1. `*WARNING reading …` / `*WARNING in calinput …` (ccx changed the model) → `SolverFailed`
   naming the card, first, because a skipped card can cause every other symptom.
2. Nonpositive Jacobian → `SolverFailed` naming the element and where it is (corner centroid), with
   a re-mesh fix. **Adopted from FreeCAD**, which lists the element ids.
3. Zero pivot / singular → `RigidBodyMotion` (as before).
4. `*ERROR in PCG: no convergence` → `SolverFailed` advising the direct solver.
5. Any other `*ERROR` → `SolverFailed` with the line.
6. Otherwise the run is good, and every other `*WARNING` is returned in `SolveResult.warnings`
   (one line each) instead of being dropped. The server should show them in the quality block;
   that is in `apps/server/src/pipeline`, which another change owns.

Tests: `packages/solver-calculix/test/solver-log.test.ts`.

## Result files

### .frd

FreeCAD reads fixed columns (`-1` lines, I10 id, E12.5 values), keeps every step and eigenmode,
and replaces `NAN(IND)` (a Windows C runtime spelling) before parsing. Ours reads the same
columns, requires DISP and STRESS for every node and handles Fortran's E-less three-digit
exponents (`1.234-100`), which FreeCAD's `float()` would reject.

- **Adopt theirs:** NaN spellings (`NaN`, `NAN`, `NAN(IND)`) all read as NaN.
- **Bug in ours:** a NaN was reported as "missing values for some nodes", sending the user to look
  for a truncated file instead of a diverged solve. Missing lines and non-finite values are now
  told apart ("values that are not a number … the solution diverged"). Test: `readers.test.ts`.

### .dat

FreeCAD's .dat reader only reads eigenvalues; reactions come from `TOTALS=ONLY`. We read nodal RF
(for moment balance), totals and integration point stresses (for the singularity check).

**Bug in ours:** the peak von Mises per element started at 0 and took the max over the printed
points, so an element with no printed stresses, or with NaN stresses (`NaN > 0` is false), read
as 0 MPa. A truncated or diverged .dat thereby fed zeros to the singularity check. `parseDat`
now refuses both (`ResultsUnreadable`). Test: `readers.test.ts`.

### Other edge cases checked

- Old results: both delete `job.frd`/`.dat` (we also `.sta`, `.cvg`) before running, so a failed
  run never reads the previous run's files.
- Several increments in one file: FreeCAD keeps each step; our linear static step has one
  increment, and a later block would overwrite an earlier one (last wins), which is right.
- frd stress order is xx yy zz xy yz zx; .dat is xx yy zz xy xz yz. FreeCAD swaps the last two to
  its own order; ours passes them in the right order to von Mises. No change.

## Output requests and solver options

FreeCAD: `*NODE FILE` U; `*EL FILE` S, E (plus PEEQ, HFL when relevant); `*NODE PRINT, NSET=…,
TOTALS=ONLY` RF per fixed or displacement constraint; `*OUTPUT, FREQUENCY`. It writes no `*EL
PRINT`. The solver keyword is the user's choice; "default" omits it and ccx picks PARDISO when
linked, else SPOOLES. Mixed precision for PaStiX is an environment variable.

Ours: U and S to .frd, RF per node and totals per support (`TOTALS=YES`, needed for moment
balance), S at integration points to .dat (needed for the singularity check), solver chosen from
the SPOOLES memory estimate. **Keep ours.** E is not needed (we report stress), and adding it
would grow every .frd.

## Contact and tie (H5)

FreeCAD's two bonded/contact idioms:

- **Tie** (`write_constraint_tie.py`): `*SURFACE` element-face sets (`elem, S<n>`) for a dependent
  (slave) and independent (master) surface, then `*TIE, POSITION TOLERANCE=t[, ADJUST=NO], NAME=…`
  / `dep, ind`. Their example (`constraint_tie`) ties two cone shells with a 25 mm tolerance.
- **Contact** (`write_constraint_contact.py`): `*CONTACT PAIR, INTERACTION=…, TYPE=SURFACE TO
SURFACE[, ADJUST=…]`, `*SURFACE INTERACTION`, `*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR |
HARD | TIED` with a slope, optional `*FRICTION`, and `*CONTACT PRINT` CF, CFN, CFS.

For H5 (bonded contact) we should:

1. Keep the conformal path first: our mesher already fragments touching solids, so shared faces
   get shared nodes, which is exact bonding at no cost. This covers parts modelled in contact.
2. Use `*TIE` only for non-matching meshes or small gaps, with the finer mesh as the dependent
   surface (ccx's rule; FreeCAD leaves the choice to the user). Our `ElementFace` local face n
   maps to `S<n>` directly. Use a position tolerance from the gap, not a fixed number, and refuse
   (not warn) when ccx reports dependent nodes outside the tolerance, since those nodes are left
   free: an un-bonded node is a silently wrong result.
3. Mark tied nodes so the rigid-body check counts a tie as connecting the two bodies (today it
   sees two components).
4. Real contact (`*CONTACT PAIR`) is nonlinear (increments, convergence) and out of scope for H5.

## Shells and beams (H6)

FreeCAD writes `*SHELL SECTION, ELSET=…, MATERIAL=…, OFFSET=o` / thickness, `*BEAM SECTION, …,
SECTION=RECT | CIRC | PIPE | BOX` / dimensions / 1-direction, `*NODE FILE, OUTPUT=2d` (or 3d), and
holds dofs 4-6 at shell and beam nodes for "fixed". Points to carry over:

- ccx expands S6 shells into C3D15 wedges and beams into C3D20R bricks. With `OUTPUT=2d` the
  results are mapped back to the shell mid-surface nodes; stresses are then top/bottom surface
  values that need a separate field. Reaction forces at expanded nodes come back at the original
  node only with `OUTPUT=2d`.
- Rotational dofs exist only at shell/beam nodes; our constraint rows (3 dofs) need a 6-dof
  variant there, and the rigid-body check must count rotations.
- Mixed solid + shell meshes need split node sets (FreeCAD's `NodesSolid` / `NodesFaceEdge`).
- Beam section orientation (the 1-direction) must be given per element set; FreeCAD derives it
  from a rotation property and warns that only one beam rotation per analysis is supported.

## Units

FreeCAD's writer states its system in the deck footer: mm, t, s, K → N, MPa, t/mm³, mm/s². Ours is
the same (ARCHITECTURE "Units"), and Gmsh imports STEP in mm (`Geometry.OCCTargetUnit = "MM"`), so
an inch STEP file is converted on import. **Keep ours.**

## Meshing

FreeCAD's Gmsh tool writes a `.geo` file with `Mesh.ElementOrder = 2`, `SecondOrderLinear = 0`
(curved midside nodes on the CAD surface), optional `HighOrderOptimize`, `MeshSizeFromCurvature`,
`OptimizeNetgen`. It finds inverted curved elements only when ccx fails. Ours uses the same curved
second-order options through the Python API, Delaunay 3D (HXT is banned: it overshoots the
refinement field and hides singularities), single-threaded for repeatability, and reports Gmsh's
minSICN, which accounts for curvature (checked: folding one midside node of a good tet takes it
from 0.31 to -0.53); the server refuses minSICN ≤ 0 before ccx runs. **Keep ours.**

## Benchmark candidates from FreeCAD's examples

FreeCAD's `femtest` mostly checks written decks against stored `.inp` files; only `box_static` and
`box_frequency` compare solver results (ranges from their own coarse mesh, so they need their
mesh). These examples state an analytical answer and match what we support (C3D10 solids, fixed
support, force, pressure, gravity, remote moment):

| Case (FreeCAD `femexamples/`)      | Model                                                                                                                      | Reference                                                             | Exercises                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `ccx_rigid_body`                   | Elliptic shaft, semi-axes 100 × 50 mm, 1000 mm long, steel, one end fixed, 1 kN·m torque on the other end                  | Max shear 2.547 MPa (τ = 2T/(π a b²))                                 | Remote moment on a face; non-circular torsion (new: our torsion case is circular) |
| `ccx_axisymm_shaft`                | Stepped shaft Ø75 → Ø50, R5 fillet, axial tension 0.509 MPa on the Ø50 end, ν = 0 (axisymmetric in FreeCAD; revolve to 3D) | Peak von Mises 0.965 MPa at the fillet (Kt ≈ 1.9, Peterson)           | Pressure on an end face, fillet stress concentration, converged peak              |
| `constraint_selfweight_cantilever` | 1000 × 1000 × 32000 mm steel beam, ρ = 7900 kg/m³, one end fixed, gravity                                                  | Tip deflection 576.8 mm, root stress ≈ 235 MPa (q L⁴/8EI and 3ρgL²/h) | Gravity on a slender beam (L/h = 32, ours is stockier)                            |
| `ccx_cantilever_faceload`          | 1000 × 1000 × 8000 mm steel, one end fixed, 9 MN on the tip face                                                           | Euler–Bernoulli 87.8 mm plus shear (Timoshenko)                       | Face force on a deep beam (shear deflection matters at L/h = 8)                   |
| `box_static`                       | 10 mm steel cube, one face fixed, 40 kN face force, 1000 MPa pressure on another face                                      | Their stored `.frd`/`.dat` (same deck, their mesh)                    | Reader regression: real ccx output with pressure and force on one model           |

Not candidates (we lack the feature): `ccx_cantilever_prescribeddisplacement` (prescribed
displacement), `material_multiple_*` (several materials), `constraint_tie` and
`constraint_contact_*` (H5; no numeric reference), `square_pipe_end_twisted_*` and the
`ccx_cantilever_ele_*`/`beam_*` cases (H6), `constraint_transform_torque` (no reference),
frequency, buckling and thermal cases (other analysis types).
