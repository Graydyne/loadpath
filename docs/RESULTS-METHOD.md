# How Loadpath computes results

This page explains, for engineers, what happens between pressing Run and reading a peak stress
and a safety factor. Every statement here describes the code as it is; the file that does each
step is named so you can check it. If you come from a commercial FEA tool, the last section lists
the places where an honest model of the same part can still give a different number.

Loadpath runs a linear static analysis: small displacements, linear elastic isotropic material,
no contact. The solver is CalculiX 2.24 (`ccx`), run as a separate, unmodified program; the
mesher is Gmsh. References to "the CalculiX manual" mean the _CalculiX CrunchiX User's Manual,
version 2.24_ (G. Dhondt), cited by keyword or section name.

## The element and the automatic mesh

Every part is meshed with 10-node quadratic tetrahedra, CalculiX element type `C3D10` (manual:
"Element Types", the C3D10 entry). Displacement varies quadratically inside each element, so strain
and stress vary linearly. Quadratic tetrahedra represent bending and stress gradients far better
than 4-node linear ones, which are too stiff in bending and are not used anywhere in Loadpath.
CalculiX integrates C3D10 with 4 integration points.

Gmsh builds a linear tetrahedral mesh first, then promotes it to second order, placing midside
nodes on the CAD surfaces (`packages/mesher-gmsh/python/mesh_step.py`). A curved element whose
quality (Gmsh's scaled Jacobian, SICN) falls below 0.1 has its midside nodes moved back onto the
straight chord, so no element folds; Loadpath does this instead of Gmsh's high-order optimizer
because the optimizer does not give the same mesh run to run.

The automatic size (`packages/mesher-gmsh/src/auto-mesh.ts`) works like this:

- **Global size** = the part's bounding-box diagonal / 40. The presets scale that: `coarse` ×2,
  `auto` ×1, `fine` ×0.5. You can also set a size in mm.
- **Holes and inside fillets** (concave cylinders and spheres) with a radius smaller than the
  global size are refined on their own faces to their radius, rounded into at most one size per
  octave.
- **Thin walls** (two opposing planar faces whose outlines overlap) are refined on both faces to
  half the wall thickness, so there are at least two quadratic elements through it.
- **Curvature**: Gmsh is asked for at least 12 elements round a full circle on every curved face,
  with a floor so tiny fillets cannot ask for millions of elements.
- **Budget**: the whole mesh is estimated in advance and kept within 150,000 elements (scaled by the
  preset). When refinements would exceed it, the smallest local sizes are floored at a fraction of
  the global size; the global size is never coarsened to pay for them.
- Your own `mesh.refine` items (on faces, or in a ball around a point) are added on top.

The mesh check fails the run if any element is inverted (minimum SICN ≤ 0), and warns when more
than 1% of elements have SICN below 0.2.

## How stresses are recovered and averaged

CalculiX computes stress at each element's integration points. For the result file
(`*EL FILE`, `S`), it extrapolates those integration-point stresses to the element's nodes and
then averages, at each node, the values from every element that shares it (manual: `*EL FILE`).
Loadpath reads these averaged nodal stress components from the `.frd` file
(`packages/solver-calculix/src/readers.ts`) and computes von Mises and the principal stresses from
the averaged components at each node (`packages/solver-calculix/src/solve.ts`). It does not average
von Mises values themselves. Patch recovery is used only for the error estimate (below), never for
a reported stress.

Every reported stress peak, plot range and safety factor is taken from these averaged nodal
values on the part's outer surface nodes (corner and midside), excluding singular regions (below).
CalculiX's raw integration-point stresses are also read (`*EL PRINT`, all 4 points of every
element). They feed the element stress switch and the error estimate below, and the singularity
check's per-element peak; the default plots and peaks stay averaged.

What averaging does to peaks: at a stress concentration the elements around a node disagree, and
the average sits between them. With a coarse mesh this usually lowers the peak compared with the
largest unaveraged element value, and it smooths away the element-to-element jumps that show the
mesh is too coarse there. That is why Loadpath does not trust a peak on one mesh alone: it
refines around the hot spots and solves again (see "Singularities" and "Convergence"). Cook,
Malkus, Plesha and Witt, _Concepts and Applications of Finite Element Analysis_, 4th ed. (Wiley,
2002), discuss nodal averaging and its effect on accuracy in their treatment of stress
calculation and error estimation; Zienkiewicz and Zhu, "The superconvergent patch recovery and a
posteriori error estimates. Part 1: The recovery technique", _Int. J. Numer. Methods Eng._ 33
(1992) 1331–1364, describe the patch-recovery alternative that some tools use instead.

### Averaged or element stress

Stress plots have a switch (`results.render {field: "vonMises", stress: "element"}`, `view.set
{stress}`, the toggle under the app's stress legend). "Averaged" is the default described above.
"Element" shows each element's own stress before averaging: Loadpath extrapolates the element's 4
integration points to its corners exactly as CalculiX does (coefficients 1.927051 on the corner's
own point and −0.309017 on the others, edge nodes the mean of their two corners), takes von Mises
of that element's tensor at the node, and shows at each node the largest value over the elements
meeting there (`apps/server/src/pipeline/stress-recovery.ts`). Averaging those same element
tensors reproduces the nodal stress CalculiX writes to within 1e-4 (a test checks it on a real
solve), so the two states differ only by averaging.

Because von Mises is convex, the von Mises of an average is never above the largest von Mises of
what was averaged, so the element value at a node is always at least the averaged one. This is
the worst element at the node, not a per-element mean of its integration points (which some tools
call "element stress"); the larger of the two conventions is the one to compare with a tool's
unaveraged peak. The peak is reported as `peaks.vonMisesElement` beside the averaged peak, and
singular regions are hatched and left out of both. The convergence check says how far the element
peak sits above the averaged one: a gap of more than a few percent means the elements disagree
there and the mesh is still coarse.

## The error estimate

The error plot (`results.render {field: "error"}`) and the `error` value in every probe show where
the mesh is too coarse for the stress. It is the Zienkiewicz–Zhu estimate: Zienkiewicz and Zhu, "A
simple error estimator and adaptive procedure for practical engineering analysis", _Int. J. Numer.
Methods Eng._ 24 (1987) 337–357, doi:10.1002/nme.1620240206, with stresses recovered by
superconvergent patches (_IJNME_ 33 (1992) 1331–1364, doi:10.1002/nme.1620330702).

1. **Recovery.** For each corner node, a polynomial is fitted by least squares to the
   integration-point stresses of the elements around it (a full quadratic, 10 terms, when the
   patch has at least 4 elements and the fit is well conditioned, otherwise linear). On the
   surface the patch also takes the next ring of elements, so the fit is not extrapolated from
   one side. Each polynomial is evaluated at its own node and the adjacent edge nodes, and the
   values are averaged: that is the recovered stress σ\*.
2. **Error per element.** η²ₑ = ∫ (σ\* − σₕ)ᵀ C⁻¹ (σ\* − σₕ) dV over the element, with σₕ the
   element's own stress, both interpolated with the 10-node shape functions and integrated exactly
   with the tetrahedron's mass matrix.
3. **Indicator per node.** The error energy density over the elements meeting at the node, divided
   by the part's mean strain energy density, square-rooted: sqrt((Σ η²ₑ / Σ Vₑ) / (U / V)). Edge
   nodes take the mean of their two corners.

The indicator is a ratio with no unit. 0.1 means the local error in the stress is about a tenth of
the part's mean stress level; it is **not** a percentage error of the peak, and Loadpath never
words it as one. It compares places within one run and the same place between meshes: where it
is largest, refine (`mesh.refine`). On the tests it estimates the true energy-norm error of a
quadratic stress field to within 10 % and falls when the mesh is refined; on `plate-hole-kt` it falls at the hole edge from 2.5 mm to 1.25 mm, and on `plate-hole-kt-peak`
(the same plate meshed uniformly, without the hole refinement) its whole-part peak falls from
0.020 to 0.0091 (the benchmarks in [benchmarks/REPORT.md](../benchmarks/REPORT.md) fail if they
do not). With a refined hole and a coarse plate, the peak sits where the two mesh sizes meet, so
it need not fall when only the plate's size is halved. Its peak over the surface
is `peaks.error`, found over trusted nodes only, and the convergence check names the region where
it is largest.

**Why not CalculiX's `ERR`.** CalculiX 2.24 can write an error output (`*EL FILE` `ERR`, shown as
`STR(%)`). It is not an energy-norm estimate: for each node it compares the extrapolated stresses
of the elements meeting there and scales their spread by a fixed factor (30 for C3D10) into a
percentage. That makes it a heuristic of element disagreement, worded as a percentage of the
stress, which is exactly the wording this page rules out. Loadpath writes `S, NOE` (no `ERR`) and
computes the estimate itself from the integration-point stresses.

## How loads are applied

Every surface load is turned into nodal forces by Loadpath itself and written to CalculiX as
`*CLOAD` (`packages/solver-calculix/src/loads.ts`). The integration uses the quadratic shape
functions of each 6-node element face with a 7-point (degree 5) triangle rule over the curved
face, so the nodal forces are the consistent ones, ∫ Nᵢ t dA. Two consequences surprise people:
on a flat quadratic face under uniform load the corner nodes receive zero force and the midside
nodes carry it all, and on curved faces the forces follow the true curved area.

- **Force on a face**: a uniform traction equal to the total force divided by the selected area.
  The resultant is exactly the force you entered.
- **Pressure**: normal to the surface at every integration point, positive into the material.
- **Gravity**: written as `*DLOAD … GRAV` and integrated by CalculiX over every element's volume
  using the material density.
- **Bearing load** on a hole: a contact pressure p = max(0, r·a) acting outward along the radius,
  which on a whole hole is the usual cosine distribution over the half of the bore facing the load
  and zero on the other half. The vector `a` is solved for (Newton's method) so the resultant equals
  the requested force exactly, also when you select only part of a hole. The force must be
  perpendicular to the hole axis: a direction within 2° of that (such as one typed from an axis
  printed to three decimals) is turned square to the axis, and the change says so; one further off
  is refused. If the selected faces cannot carry the force with pressure
  centred within 45° of the load direction, the run is refused rather than piling all the pressure
  on one edge.
- **Remote load** (a force and moment at a point off the part): spread over the selected faces
  the way a distributing coupling does (manual: `*DISTRIBUTING COUPLING`, for the idea; Loadpath
  computes the forces itself). Each face node gets a weight wᵢ = ∫ Nᵢ dA; the force is shared in
  proportion to the weights, and the moment (including the moment of the force about the faces'
  weighted centroid) is added as forces proportional to wᵢ and to the distance from the centroid.
  The faces are not made rigid; they stay free to deform. A remote load on faces whose nodes all
  lie on one line is refused, because they cannot carry a moment.

Supports are written as `*BOUNDARY` and `*EQUATION` constraints (`constraints.ts`): fixed holds all
three translations of each node; sliding holds the face-normal direction; pinned (on a hole) holds
each node axially and radially, leaving rotation about the axis free. Before CalculiX runs,
Loadpath checks that the supports remove every rigid-body motion and refuses the run, naming the
free motion, if they do not.

## Singularities: detection and exclusion

Some stresses have no finite value in a linear elastic model: a sharp inside corner, the edge of a
perfectly rigid support, the edge where a load stops. Refining the mesh there makes the peak grow
without limit (M. L. Williams, "Stress singularities resulting from various boundary conditions in
angular corners of plates in extension", _J. Appl. Mech._ 19 (1952) 526–528). Reporting such a
peak would make the safety factor depend on the mesh, so Loadpath checks for it on every run
(`apps/server/src/pipeline/singularity.ts`):

1. **Find hot spots**: after the first solve, surface nodes are taken in descending von Mises
   order, keeping up to 3 spots, and any further spot that ties the weakest of them (see "Ties"
   below). A spot must exceed both 30% of the peak and 1.01 × the median surface stress, must be
   at least 4 element sizes from another spot, and only one spot may sit on each sharp edge or
   support/load boundary. A spot **sits on** a feature when it is within one local element size
   of it; a spot only near a feature has no cause of its own.
2. **Refine and solve again**: the smallest face each spot lies on is re-meshed at half the local
   element size, and so is a ball around each place the verdict will be read (the first mesh's
   trusted peak and every place that ties it), and the whole model is solved again. The second
   mesh may have at most twice the first one's nodes; spots that do not fit, a tie at a time, are
   reported as unchecked.
3. **Compare**: within 1.5 local element sizes of each spot, the peak von Mises on the two meshes
   is compared, leaving out nodes within one element of any feature the spot does not sit on, so
   a fillet beside a singular edge is not charged with the edge's growth.
   - On the edge of a **fixed** support (where the rigid hold meets a free face): **singularity**,
     whatever it grew. Theory says it is unbounded (Williams 1952), and one halving can read that
     as anything from 0 to +40%: a fixed bore read +9.7%, was called converged, and the verdict
     was read off it, where "refine the mesh" can never settle it.
   - Growth of 10% or less: **converged**.
   - Growth above 10% on a sharp concave edge, or on the edge of a sliding or pinned support or a
     load: **singularity**.
   - Growth above 10% anywhere else: **not converged**. It stays in the results, and the
     convergence check warns.

   A singular edge or boundary is excluded whole, because it is singular along its length (see
   "How far from a singularity" below). Its advice is the modelling change (add a fillet, hold
   the clamped mating face, spread the load), never a refinement; the summary's type has no room
   for one, and a spot inside an excluded region is never offered "refine here" either.

### Ties

Two stresses within 5% of each other are a **tie**: which reads higher is mesh noise, not
mechanics. A symmetric part is full of ties. The L-bracket's two bolt holes read 91.9 and
88.4 MPa on one mesh and 92.66 and 92.65 on another build of the same Gmsh, and beside each hole
the top and the underside of its 5 mm base read within a few percent of each other. Every choice
the check makes by ranking stresses takes a tie whole, so the verdict never depends on which of
two mirror-image places a mesh happens to read, or number, first:

- A spot that ties the weakest of the 3 kept is kept too, if it also stands out from the surface
  (1.01 × the median). A place that reads like the rest of the part is never a spot.
- A spot stands for the places of its cluster that tie it: their faces are re-meshed with its
  own (the top and the underside of a plate beside a hole).
- The node budget serves spots by purpose: those on a feature first (they decide what the
  verdict leaves out), then the places the verdict may be read, then smooth spots (they only
  decide a warning); within each, tied groups in stress order, each checked whole if it fits.
  One that does not (a near-uniform field ties everything) is checked a spot at a time: the edge of
  a fixed support first, because its stress is always singular, then in order of position, x then
  y then z. What the spots are and where does not depend on the mesh; which of them it read higher
  does. The estimate can pass a mesh that comes out too large. Then smooth spots are given up a
  group at a time, then the places the verdict may be read, then spots on features one by one, the
  fixed support's edge last. Spots are tied only within their purpose, so smooth spots and read-out places
  that cover a near-uniform part never take a singular edge's check down with them.
- The verdict may be read at any trusted surface place within 10% of the first mesh's trusted
  peak (the convergence check calls a change of up to 10% converged, so the refined mesh may
  name any of them): each gets a ball of its own, unless a feature spot already checked refines
  the face it lies on at least as finely. A face that merely reaches it is not enough: its
  elements may be coarser, or it may not fit the budget, as on the L-bracket. With 5% the
  bracket's refined mesh read its peak at an underside place the band had missed, on 1.55 mm
  elements.
- Where such a place is at the edge of an excluded region, the stress still falls off the
  singular edge on the scale of the exclusion distance, so the ball reaches one exclusion
  distance about the place and its elements are a quarter of that distance, not half the first
  mesh's.

Rounding does not decide either, but for the rare case below. CalculiX adds up a model in a different order on each run with more
than one thread, so a study's stresses differ in about their twelfth digit from run to run. Spots
are therefore found and ranked by stresses rounded to 6 digits, and places that then read the same
are taken in order of position (`apps/server/src/pipeline/settled.ts`); the place a peak or a
minimum is named at is chosen the same way. Before this, a bar pulled from a fixed root and meshed
at 5 mm read 2.4952 on most runs on one Mac and 2.4454 on the others: a place at the load, higher
than its neighbours only by rounding, counted as a spot, tied the root, and took the root's check
with it when the refined mesh came out too large. On Linux x86-64 the check was lost on 9 runs of 10.
`apps/server/test/rounding.test.ts` holds this.

What is left: a stress within rounding of the halfway point between two 6-digit values can still
round to either on different runs, and no number of digits removes that. On a part stressed evenly
to such a value, which of its equal places are refined for reading the verdict changes from run to
run; the fixed edge was still checked every time. The bar above with its load tuned to that point
gave the same safety factor, peak and excluded edge, to every digit, on 8 runs.

Before ties were taken whole, the L-bracket read a safety factor of 4.4434 on macOS, 4.3785 on Linux x86-64 and
4.5636 here with its faces numbered differently (`examples/rematch/l-bracket--reordered.step`):
the place the verdict was read was refined to 1.3 mm, or not at all, depending on which smooth
spot beside a hole the first mesh read highest and whether its face fitted the budget. It now
reads 4.4397 on macOS, 4.4325 with its faces renumbered and 4.4157 on Linux x86-64 (0.54% apart),
with all four places beside its holes refined to 0.5 mm on every mesh.
`apps/server/test/numbering-independence.test.ts` holds the two numberings to the 1%
cross-platform tolerance.

### How far from a singularity

Every node within an **exclusion distance** of a singular edge or boundary is left out of the
trusted results. The distance is 0.4 t, where t is the thickness of the thinnest wall that meets
at the edge (a wall is two opposing flat faces of the part, found from the CAD faces as for mesh
sizing above). On the sample L-bracket, whose base is 5 mm thick, it is 2 mm around each bolt
hole's edges. A chamfer or fillet between a feature and its wall is no wall, so where none of the
feature's faces is one, the faces next to them are looked at (a chamfered bolt bore takes its
plate's thickness). A feature with no wall even there uses t = the part's bounding-box diagonal /
40, the automatic mesh's global size, which also does not change with the mesh.

The distance comes from the geometry, never from the mesh. Until this release it was 1.5 local
element sizes, and that made the trusted peak depend on the mesh: the peak always sat on the
edge of the excluded zone, so as the mesh got finer the zone shrank and the peak walked into the
singularity. The L-bracket's safety factor went 4.90, 4.73, 3.78, 3.40 on the coarse, auto and
fine presets and at 0.7 mm, while each run reported itself converged. With the fixed distance
it reads 4.46, 4.44, 4.44 and 4.42 (the trusted peak stays at about 54 MPa, 2 mm from the hole
edges), and the robot arm link, whose peak is on a fillet with no singularity, reads 3.72 on every
preset. `bun run bench:sweep` solves both samples at every mesh in
`benchmarks/sample-verdicts.json` and fails if a verdict not marked "Not trusted" moves by more
than 10 % across them.

A spot within a singular feature's exclusion distance belongs to that feature, not to a separate
hot spot, so a run never reports a second hot spot inside a zone it already leaves out. A
singularity is listed once per feature and once per peak (two spots that read the same local peak,
or that sit on the same edge or boundary, are one), and it is named by its feature, not by a point
near it, so its name never reads like the weakest spot's beside it: a sharp edge by the edge ("the
inside corner between the base and the wall"), a support's or load's edge by what is held or
loaded ("the edge of the fixed support on the left hole in the base"), never by a fillet or
chamfer the edge runs along.

Why 0.4 t. Near a sharp notch at a plate surface the stress has three parts through the
thickness: a membrane part, a bending part and a non-linear peak that the notch adds. The
International Institute of Welding's hot-spot method reads a weld toe's stress from the surface
at 0.4 t and 1.0 t from the toe because at 0.4 t "the nonlinear component has practically
vanished and the distribution is almost linear" (J.-M. Lee et al., "Comparison of hot spot stress
evaluation methods for welded structures", _Int. J. Nav. Archit. Ocean Eng._ 2 (2010) 200–210,
doi:10.2478/ijnaoe-2013-0037, following the IIW guidance in E. Niemi, W. Fricke and S. J. Maddox,
_Structural Hot-Spot Stress Approach to Fatigue Analysis of Welded Components_, IIW collection,
Springer, 2nd ed. 2018, doi:10.1007/978-981-10-5568-3). The weld toe is modelled there as a sharp
notch, as Loadpath's sharp inside corners and rigid support edges are, so the same distance
separates the singular peak from the stress the wall carries. G. B. Sinclair, "Stress
singularities in classical elasticity—I: Removal, interpretation, and analysis", _Appl. Mech.
Rev._ 57 (2004) 251–297, doi:10.1115/1.1762503, explains why a singular value itself has no
meaning and should be read away from the singular point. Two limits: the IIW rule is written for
welded plates, and 0.4 t is where the notch peak is gone, not a place a failure criterion is
calibrated. The number Loadpath reports is the stress the wall carries next to the corner, which
is what a fillet or a real fastener would see; it says nothing about the corner itself.

Reported numbers come from the second, refined mesh when it ran. Excluded regions are hatched in
plots and listed with the reason and a fix (add a fillet, hold the mating face, spread the load). If
every hot spot is singular, there is no trusted peak and no safety factor, and the verdict says so
instead of showing a number.

Each singularity keeps the evidence: the local peak on both meshes (`singularities[].stress`,
`first` and `refined`, MPa). The callout on the part, the PNG, the verdict card, the summary text
and the report all say it the same way, "118 → 152 MPa when refined", through one formatter
(`formatRefinement`). Runs saved before this field existed read it as null and show the growth
only. The isolate view (`view.set { isolate: "singular" }`, `results.render { isolate }`) dims
everything but the excluded regions, so the corners the numbers leave out are easy to find.

## Quality checks

Every run carries a quality block (`apps/server/src/pipeline/summary.ts`):

- **Rigid-body motion**: the supports must hold the part (checked before solving).
- **Equilibrium**: the applied nodal loads and the support reactions must sum to zero force and
  zero moment. CalculiX's printed reaction (`*NODE PRINT`, `RF`) includes loads that act on
  supported nodes, so Loadpath subtracts those first. The force residual is |ΣF| divided by the
  larger of Σ|applied| and Σ|reaction| (sums of magnitudes, so self-balanced load sets do not
  divide by zero); the moment residual is |ΣM| divided by that force scale times the model's
  bounding-box diagonal (`packages/solver-calculix/src/equilibrium.ts`). The larger of the two must
  be at most 0.1% to pass; up to 1% warns; above 1% the run is refused and no numbers are shown.
- **Mesh**: fails on inverted elements (the run is refused); warns above 1% poorly shaped elements.
- **Convergence**: the check compares exactly what the verdict reports. The minimum safety factor
  (and the trusted peak von Mises behind it) on the first mesh is compared with the same quantity
  on the refined mesh, with singular regions excluded from both by the same exclusion distance.
  The place of the first mesh's trusted peak, and every place that ties it, is always among the
  places the refined mesh makes finer (see "Ties"), so the comparison tests the number that is
  reported, not a neighbour of it.
  - A change of 10% or less passes.
  - A change above 10% **fails**: the result reads "Not trusted" and says plainly that the safety
    factor depends on the mesh, with both values. The suggested fix halves the mesh again in a ball
    around the trusted peak (`mesh.refine` with `around`), not the whole part, which would cost
    about 8× the elements.
  - A trusted peak the refined mesh did not make finer (its refinement did not fit the node
    budget), or a hot spot classified as not converged, warns.

  This is a local, one-step check around the hot spots, not a full mesh-convergence study.

- **Singularities**: lists every excluded region and any hot spot left unchecked.
- **Solver**: any warning CalculiX printed is shown, and the result reads as trusted with caveats.
- **Mesh independence**: only after a mesh study (next section).

## Mesh independence (three meshes)

On request (`study.converge`, the app's "Check mesh independence", `loadpath converge`, MCP
`study_run` with `converge: true`), Loadpath solves the run's study on two more meshes and judges
the verdict's numbers by the Grid Convergence Index of Roache (1994), computed as Celik et al.
(2008) set it out. The verdict is still judged on the run's own (fine) mesh; the study adds an
error band beside it and never changes the outcome (`packages/study/src/gci.ts`,
`apps/server/src/pipeline/mesh-study.ts`).

**The three meshes.** The run's final size field (global size, the automatic hole, fillet,
thin-wall and curvature sizes, the hot-spot refinement and every `mesh.refine`) is multiplied by
r = 1.5 and r² = 2.25 inside the mesher (`sizeFactor` in `mesh_step.py`), with the fine mesh's
curvature floor held, so all three meshes come from one field. The effective size is measured on
each mesh, h = (ΣΔVᵢ / N)^(1/3) over the elements in a measuring ball (centred on the governing
point, radius twice the coarse mesh's local element size there) for stress and over the whole
part for displacement; the measured ratios, not 1.5, go into the computation. With
`region: "peak"` only a ball round the weakest spot (4 times the radius of the hole or fillet it
lies on, at least 6 local element sizes) is coarsened, and only the peak stress and safety
factor are studied.

The coarser triplet is refused, and two finer meshes (r⁻¹, r⁻²) are tried instead, when a sizing
rule would have to be bent to make it: an element on a wall's face more than twice as long as the
wall is thick (larger elements can only lie flattened across it), or fewer than 6 elements round
the hole or fillet at the weakest spot on the coarse mesh. The finer triplet must stay within 8
times the run's nodes and pass the memory estimate; otherwise there is no number, only the
reason and a pointer to the region study. (At r = 1.5 the finer triplet's finest mesh has about
11 times the elements, so a whole-part finer study never fits; the region study is the answer.)

**The same region on every mesh.** The singularity check is not run on the extra meshes. Its
excluded regions are places (every point within a distance of a singular feature on the run's
mesh), so each extra mesh's trusted nodes are those outside the same places. The three values are
values of one quantity: the largest trusted surface von Mises stress, the safety factor from it,
and the largest displacement. Each excluded region's own peak is also read on the three meshes;
one that settles is flagged as a possibly cautious exclusion, never un-excluded.

**The computation** (Celik et al. 2008), with φ₁, φ₂, φ₃ on the fine, medium and coarse meshes:
ε₂₁ = φ₂ − φ₁, ε₃₂ = φ₃ − φ₂, s = sign(ε₃₂/ε₂₁); the observed order p solves
p = |ln|ε₃₂/ε₂₁| + q(p)| / ln r₂₁ with q(p) = ln((r₂₁ᵖ − s)/(r₃₂ᵖ − s)) by fixed-point iteration
from q = 0 (50 steps, to 1e-6); φ_ext = (r₂₁ᵖ φ₁ − φ₂)/(r₂₁ᵖ − 1); and
GCI = 1.25 |(φ₁ − φ₂)/φ₁| / (r₂₁^p′ − 1) with p′ = min(p, 2), the formal order of quadratic
tetrahedra for stress. The band is φ₁ ± GCI·|φ₁|; the safety factor's is yield over the stress
band's ends. The computation reproduces Celik et al.'s Table 1 (`packages/study/test/gci.test.ts`).

**When there is no band.** Taken in order, the first that applies:

| Finding                 | Test                                                                                | Status          |
| ----------------------- | ----------------------------------------------------------------------------------- | --------------- |
| Within re-meshing noise | both changes at most 0.5 %                                                          | `independent`   |
| Oscillating             | s < 0                                                                               | `oscillating`   |
| Diverging               | \|ε₃₂\| ≤ \|ε₂₁\| (the change grows as the mesh gets finer), or p does not converge | `diverging`     |
| Too slow / too fast     | p < 1 or p > 3 (outside half to one and a half times the formal order 2)            | `notAsymptotic` |
| Band                    | otherwise                                                                           | `band`          |

The diverging test reads the changes alone, since both steps are made with the same factor 1.5;
the measured ratios differ from it by the mesher's slack, and enter only the order and the band.
A singular edge, whose stress rises by about the same amount at each step, reads as diverging.

**The check.** `meshIndependence` passes when every quantity has a band or is independent and the
target safety factor lies outside the band; warns when the target is inside it (the verdict could
change on a finer mesh), or when a quantity has no band; fails when one diverges. Its value is the
safety factor's (else the stress's) GCI in percent. The convergence check above is unchanged and
points to this one. The study is kept with the run's results beside the study file
(`.loadpath.results`), so it reopens with them; the study file itself is unchanged.

References: P. J. Roache, "Perspective: A Method for Uniform Reporting of Grid Refinement
Studies", _J. Fluids Eng._ 116 (1994) 405–413; I. B. Celik, U. Ghia, P. J. Roache, C. J. Freitas,
H. Coleman and P. E. Raad, "Procedure for Estimation and Reporting of Uncertainty Due to
Discretization in CFD Applications", _J. Fluids Eng._ 130 (2008) 078001.

## Safety factor

The safety factor at each node is yield strength / von Mises stress, using the averaged nodal
stress (capped at 1000 where the part is nearly unstressed). The reported minimum is the lowest
value over trusted surface nodes, at the same place as the trusted peak von Mises. This is the
distortion-energy (von Mises) criterion for ductile materials; see Budynas and Nisbett,
_Shigley's Mechanical Engineering Design_, 10th ed., section 5–5, "Distortion-Energy Theory for
Ductile Materials".

The yield strength comes from the assigned material. Library materials state whether the value is
a specified minimum or a typical value, and cite its source; a custom material uses the value you
enter. With no yield strength there is no safety factor. Below 1 the verdict is "Yields"; with a
target set, it passes or fails against that target. For 3D-printed plastics the verdict adds a
note that strength across the layers is lower than the isotropic properties assume, so the result
is optimistic.

The criterion is applied as written: it does not account for brittle materials (cast iron, most
printed plastics in tension), fatigue, buckling or stresses beyond yield, which a linear analysis
cannot follow.

**Below target.** `peaks.safetyFactor.belowTarget` is the share of the trusted volume whose
safety factor is below the target, or below 1 (yield) when no target is set
(`apps/server/src/pipeline/below-target.ts`). Each element counts whole, by the mean safety
factor at its four corner nodes, weighted by its straight-sided volume; an element with any
untrusted corner is left out of both the share and the whole, as the peaks leave out singular
regions. It is null when there is no minimum safety factor. The below-target view (`fos:
"belowTarget"`) draws the same split in two colours, red below and grey at or above, and its
legend states the share.

## Parts that move too far to judge

A linear analysis writes equilibrium on the undeformed shape, so its numbers mean nothing once the
part has moved a good part of its own size. Every verdict therefore carries how far the part moves
(`verdict.motion`): the largest displacement over the bounding-box diagonal. Above 10 % nothing
passes: a part that would have held gets "No verdict: the part moves 279 % of its size, further
than a linear analysis can follow." A part that fails still fails. The usual cause is a modulus
typed in MPa for GPa, which leaves the stress as it was and moves the part 1000 times further.

- **Static and thermal stress** judge the displacement of the run; a scaled sweep row, that
  displacement scaled. With large deformation on, the solve follows the part and no limit applies.
- **Fatigue** judges the displacement at the spectrum's largest block, since each block is the one
  solve scaled.
- **Buckling** judges the displacement under the study's loads: the factors are those of the
  undeformed shape.
- **Frequency and heat studies** have no load that moves the part, so no limit applies.
- **The design loop** lists such a version as one that moves too far to judge, never as best.
- **Results kept by an older Loadpath** are judged on opening, from their own displacement. A
  buckling run kept none, so one that held then reads as no verdict until it is run again.

A pass is only ever made by `passingVerdict` (`packages/study/src/verdict.ts`), which asks for the
motion. `--assert "sf>=2"` checks one number, and fails when that number cannot be judged by: the
part moves too far, or the badge is red. It does not need the study to set a target.

## When a result cannot be trusted

A red badge means a quality check failed, so its numbers say nothing for the part:

- **It would have passed:** there is no verdict. The headline is "No verdict: this result can't be
  trusted yet." and the detail is the failed check's own message, the gravest first (forces that
  don't balance come before a mesh that hasn't settled).
- **It fails its target:** it still fails, with a note that the real number could be better or worse.
- **Amber** changes nothing: the verdict stands, with its caveats.
- **A mesh study** that finds a number diverging takes a pass back; one that settles returns it.
- **Results kept by an older Loadpath** are judged this way when they are read, in the app and in
  the projects list. The saved file is left as it is. The projects list does not load the part, so
  a run that never kept how far it moves says "Open to see the verdict" there. Opening it works
  the verdict out, with no new run.

Every study type ends in `concluded` (`packages/study/src/verdict.ts`), which gives out the verdict
and the badge together.

## Which version can be best

With a goal set, a version can only be best when its run is trusted, meets the study's targets and
its verdict does not fail, on any criterion: plastic strain, joint separation, temperature and
fatigue life as much as the safety factor. The reason shown is the verdict's own.

A target can change without a new run. Each candidate therefore keeps its verdict with the criteria
it was judged against and the value measured for each (`packages/contracts/src/criterion-ranking.ts`).

- While the criteria are the same, the verdict decides.
- When one changed, each is judged again from its measured value. Where that value cannot answer,
  the version is listed as one to run again: a fatigue safety factor belongs to the life it was
  found at, for example.
- A failure no target decides stays: the part buckles, yields on the first cycle, or is below
  company standard.
- A candidate recorded before Loadpath kept its verdict may hide a failure, so it is listed and
  counts once that version is run again.

## Plastic strain (static study with plasticity)

With plasticity on, the metal yields along its true stress-strain curve (isotropic hardening,
CalculiX `*PLASTIC`), and the verdict judges the equivalent plastic strain instead of the safety
factor. The plastic strain is read like stress: over trusted surface nodes, with singular spots
left out, compared between meshes, and checked again with the load steps halved.

**The curve.** A custom or company material gives its own true stress-strain curve with its
source. Library metals that MIL-HDBK-5J draws a typical room-temperature tensile curve for carry
that curve (21 of them; `material-plastic-library.test.ts` lists each reading). The handbook
draws these curves from the Ramberg–Osgood relation e = f/E + 0.002 (f/TYS)^n (eq. 1.3.9) and
prints n on each figure; TYS, the product's average 0.2% offset yield (section 9.8.4.1), is
printed on some figures and tables and otherwise read where the vector curve crosses the 0.2%
offset line. The relation with the printed n reproduces the drawn curves to within 0.2% in stress
above 0.05% plastic strain (2% for C17200). Loadpath evaluates it at 24 plastic strains spaced
evenly in their logarithm from the proportional limit (0.01%, section 1.4.4.2) to where the
figure stops drawing (0.2% to 0.5% plastic strain), and converts each at constant volume to true
stress σ = f (1 + e) and true plastic strain ln(1 + e) − σ/E. Past the last point CalculiX holds
the stress flat and the `curveRange` check says so. Where a figure shows several directions the
curve with the lowest yield is taken; where the handbook draws the temper only in another product
form (7075-T6 and 2014-T6 sheet, annealed Ti-6Al-4V sheet) that product's curve is used and the
source says so. Metals the handbook draws no curve for keep none, and a plastic study on them is
refused (`PlasticCurveMissing`): curves drawn only by strength level with a yield drop (AISI
4340), or only as scanned images (ZE41A-T5, CP titanium), are left out. These are typical curves,
not design minimums: the verdict's notes say plastic results on one are typical behaviour, not a
design allowable. Benchmark `plastic-bar-library-curve` pulls a bar of 2024-T3 past yield and
compares it with the relation evaluated directly.

**The limit.** A study sets its own with `maxPlasticStrain`, and that always wins. Without one,
each material has a default: the lower of 5% and half its elongation at break, when the library
cites that elongation. 5% is the limit EN 1993-1-5:2006 Annex C (C.8, note 2) recommends on
principal strain for plastic design of steel members by finite elements. Steel stretches 20% or
more before it breaks, so 5% leaves a wide margin; a 7075-T6 sheet stretches 8% (MIL-HDBK-5J
Table 3.7.6.0(b1)), and 5% would leave it little. Half the elongation keeps the margin. Library
elongations are the handbook's specification minimums (MIL-HDBK-5J section 1.4.1.1), or the
producer's or association's stated value; where a row's thickness range spans several values,
the thinnest step's (the lowest) is taken. A material with no cited elongation (a custom
material, AISI 1025, gray iron) is held to 5%, and the verdict says that limit is a default
taken from steel. Each node takes its material's limit; a node two bodies share takes the lower
one; the node furthest past its own limit governs. The verdict's headline names the limit's
kind, and its notes and the report name the source.

## Natural frequencies (frequency study)

A frequency study solves the undamped eigenproblem K φ = ω² M φ on the same C3D10 mesh as a static
study, with CalculiX's `*FREQUENCY` step (`packages/solver-calculix/src/eigen.ts`; CalculiX
manual §6.9.2 and the `*FREQUENCY` card, §7). The choices:

- **Mass.** CalculiX builds the consistent mass matrix of each element from the same shape
  functions as its stiffness (Archer, "Consistent mass matrix for distributed mass systems",
  _J. Struct. Div. ASCE_ 89, 1963, doi:10.1061/JSDEAG.0000939). Consistent mass bounds each
  frequency from above as the mesh is refined, so a coarser mesh reads high, never low.
- **Eigen solver.** CalculiX uses ARPACK's implicitly restarted Lanczos method in shift-invert
  mode (Lehoucq, Sorensen and Yang, _ARPACK Users' Guide_, SIAM, 1998,
  doi:10.1137/1.9780898719628), with the shift σ = 1 rad²/s² and ARPACK's own tolerance as
  CalculiX sets them (`arpack.c`). The shift lets the singular stiffness of a part the supports
  leave free be factored: its rigid motions come out near 0 Hz. The factor is PaStiX for a held
  part and SPOOLES for a free one: for a free 100 × 10 × 10 mm bar PaStiX's single-precision
  factor of K − σM returned a spurious −5.2 × 10⁴ eigenvalue and a 761 Hz mode that SPOOLES does
  not find, while held parts agree to every printed digit.
- **Mode count.** The study asks for `modes` elastic modes (6 by default). The step asks CalculiX
  for that many plus one per free motion the supports leave (from the same kinematics that
  refuses an unheld static study), so a free part still gets its elastic modes. A mode is counted
  as a rigid motion when it is below 1 Hz and below 1 % of the first elastic mode; more such modes
  than free motions means part of the model moves without deforming, and the run is refused.
- **Mass captured.** Each mode's effective mass along X, Y and Z over the part's total
  (CalculiX's effective modal mass table, manual §6.9.2) gives the share of the mass it moves.
  The `massParticipation` check warns below 90 % along any held direction: the share ASCE 7
  (2022 edition, §12.9.1.1) accepts in place of 100 % for a modal analysis. It offers twice the
  modes.
- **Shapes.** CalculiX writes mass-normalised modes; each is rescaled to a largest nodal motion
  of 1, so a shape has no size, and the place it moves most is named with its direction. The two
  modes of a pair (below) can come out as any mix of each other, a different one on each mesh, so
  both are described by the motion they share: "moving in any direction across X".

There is no safety factor: a frequency is neither good nor bad until something shakes the part.
The verdict is unchecked unless a minimum frequency or bands to avoid are set; then it holds when
the first elastic mode is above the minimum and no mode lies in a band. Two modes within 0.5 % are
reported as a pair (a square or round section bends the same way in two directions).

The benchmark `cantilever-natural-frequency` checks the first frequency of a 100 × 10 × 10 mm steel
cantilever against Euler–Bernoulli theory, f₁ = (1.87510² / 2π) √(EI / ρAL⁴) (Blevins, _Formulas
for Natural Frequency and Mode Shape_, Van Nostrand Reinhold, 1979, Table 8-1), within 2 %.

## Buckling factors (buckling study)

A buckling study solves the study's loads statically, then CalculiX's `*BUCKLE` step on the same
mesh: the factors λ for which (K + λ K_σ) φ = 0, K_σ the stress stiffness of the reference load
(CalculiX manual §6.9.4 and the `*BUCKLE` card, §7). λ times every load is the elastic bifurcation
load of a perfect part, and is what the verdict reads.

- **Signs.** A negative factor means the part would buckle only if the loads reversed; those are
  reported apart and never as the first factor. With only negative factors the run is refused.
- **No knockdown.** Real parts buckle below the bifurcation load (initial crookedness, residual
  stress, imperfection-sensitive shells). Loadpath does not yet classify the mode to pick a
  knockdown, so the verdict always says none was applied.
- **Yield first.** The reference load's static safety factor (yield over the peak nodal von Mises,
  not singularity-checked, so it is conservative) is compared with the buckling factor. When it
  is lower the part yields first and, with a target set, the verdict judges that lower factor.
  When the two are within a factor of 2 a note gives the Rankine–Merchant estimate
  1/λ_f = 1/λ_buckle + 1/λ_yield, the interaction discussed by Horne ("The elastic-plastic theory of
  compression members", _J. Mech. Phys. Solids_ 4, 1956, doi:10.1016/0022-5096(56)90083-7).
- **Critical loads.** Each load times the first factor, in the load's own unit.

The benchmark `euler-buckling` checks a fixed-free steel column 10 × 10 × 250 mm under 1 kN against
Euler's load π²EI / (KL)² with K = 2 (Timoshenko and Gere, _Theory of Elastic Stability_, 2nd ed.,
McGraw-Hill, 1961, §2.1), within 2 %. With K = 2 it is the same load as a pinned column 500 mm
long.

CalculiX's own `beamf` (frequency) and `beamb` (buckling) test decks run in the deck checks: our
ccx binary's eigenvalue and buckling factor tables, read by the product's readers, must match the
shipped reference within 3 %.

## Fatigue life (fatigue study)

A fatigue study runs the static pipeline in full (mesh, solve, singularity re-solve, every
check) and reads life from its stress (`apps/server/src/pipeline/fatigue.ts`, the computation in
`packages/study/src/fatigue/`). It is high-cycle, stress-life fatigue only: no strain-life, no
crack growth, and no new solver step.

- **The cycle.** The study's loads are the peak. A cycle reverses them (R = −1), runs from zero
  (R = 0) or between R times and once the loads; a spectrum is blocks of the same loads scaled,
  each with its own R and number of cycles. Every block is the one linear solve scaled, so the
  principal directions stay put and one signed number per node describes the whole cycle.
- **The stress measure.** Signed von Mises (von Mises with the sign of the principal stress of
  largest magnitude, the hydrostatic stress deciding a tie; Lee, Pan, Hathaway and Barkey,
  _Fatigue Testing and Analysis_, 2005, ch. 6), or for brittle-ish metals the principal stress
  of largest magnitude, signed. From it, amplitude σa = |σmax − σmin| / 2 and mean
  σm = (σmax + σmin) / 2; a compressive mean is not credited (taken as zero), as Budynas and
  Nisbett, _Shigley's Mechanical Engineering Design_, 10th ed., §6-14, do.
- **Where it is read.** Only at trusted surface nodes: outside every region the static run
  excluded as singular. A singular corner never sets the life (`apps/server/test/fatigue.test.ts`
  checks it on the L-bracket's sharp corner). The governing spot is the trusted node with the most
  damage.
- **The curve.** The library's MIL-HDBK-5J fits (equivalent stress Smax(1 − R)^m, which carry
  their own mean-stress model, so the study's Goodman, Gerber or Soderberg setting does not apply
  to them; or a fully reversed fit), or a custom or company material's endurance limit (Shigley's
  S-N line from f·Su at 10³ cycles to Se at 10⁶, §6-8, with no failure below Se), Basquin fit
  σa = a·N^b over the cycles it covers, or measured points (straight between them on log-log
  axes). Every curve carries its source; a material without one is refused, never given an
  estimated curve.
- **Never past the data.** Below a curve's lowest stress or past its last cycle count, the life
  is capped there and said to be "more than"; a life below its first count (10³ for the endurance
  line) is low-cycle fatigue and fails or is left unjudged with that reason. Each handbook fit
  carries the cycles its data cover and, for an equivalent-stress fit, the stress ratios it was
  tested at, both read off its MIL-HDBK-5J figure (the best-fit curves are drawn only over the
  data; the reading is rounded inward): 6061-T6 2 × 10³ to 10⁸, Ti-6Al-4V 10⁴ to 4 × 10⁶, 4130
  5 × 10⁴ to 3 × 10⁶ at R = −0.60 to 0.02, and so on (`material-rows.ts`, checked by
  `materials.test.ts`). A cycle at a stress ratio the fit was not tested at is refused before the
  run. A required life past the end of the data leaves the verdict unchecked.
- **Mean stress.** For a curve at zero mean stress, the equivalent fully reversed amplitude is
  σa / (1 − σm/Su) (modified Goodman, the default, Shigley eq. 6-41), σa / (1 − (σm/Su)²)
  (Gerber, eq. 6-42) or σa / (1 − σm/Sy) (Soderberg, eq. 6-40).
- **Marin's factors** (Shigley §6-9) lower the specimen's strength once, dividing the stress:
  surface ka = a·Su^b by finish (Table 6-2; never above 1), reliability (Table 6-5: 0.897 at the
  default 90 % survival), and for curves from rotating-bending tests the load factor (0.85 in axial
  loading) and the size factor (eq. 6-20, from a diameter the study gives). Temperature is 1.
- **Damage and the safety factor.** Miner's sum D = Σ nᵢ / Nᵢ over the blocks (Palmgren, _VDI-Z_
  68 (1924); Miner, _J. Appl. Mech._ 12 (1945) A159–A164); life is the cycles of the mix to D = 1.
  The fatigue safety factor is the factor every load could be multiplied by while D stays at most
  1 for the required cycles, found by bisection, so it is Shigley's nf for Goodman, Gerber and
  Soderberg alike. It holds against the target (the study's, a company minimum, or 1).
- **First cycle.** Where the static peak reaches yield at the largest block, the part yields on
  the first cycle and the verdict fails: stress-life does not apply.
- **Trust.** The static checks carry over. The convergence check is judged again for life: a
  stress that moved more than 1 % between the two meshes warns, because life goes with stress to
  a high power; and when life governs away from the stress peak the check compared, it says so.
  The `notch` check says that no notch sensitivity was applied (the computed peak is used in full,
  which is cautious at sharp notches). Weld fatigue is not assessed.

The damage plot (`results.render {field: "damage"}`) draws D per node on the surface, hatched
where the static run excluded a singularity. The cases `fatigue-reversed-specimen`,
`fatigue-goodman-mean-stress`, `fatigue-miner-spectrum` (Shigley Examples 6-2, 6-12 and 6-17,
re-derived) and `fatigue-handbook-mean-stress` (the 6061-T6 fit at R = 0) check life, damage and
the safety factor against hand calculations through the product.

## Temperatures (thermal studies)

A thermal study solves CalculiX's `*HEAT TRANSFER` step on the same C3D10 mesh a static study
uses: temperature is the element's eleventh degree of freedom, so heat and stress share the mesh
node for node (`packages/solver-calculix/src/heat.ts`; CalculiX 2.24 manual, the `*HEAT TRANSFER` card). Its boundaries (`thermal.add`) are written the way loads are:

- **Heat in** (a heat flux, a heat power on faces, a heat power in the whole part) becomes
  consistent nodal heat ∫ Nᵢ q dA (or dV), integrated by Loadpath with the 7-point face rule and
  the 4-point volume rule loads use, and is written as `*CFLUX`. The heat applied is then known
  exactly. A heat power on faces is spread by their true curved area.
- **Convection** is `*FILM` on the faces (a film coefficient and an ambient temperature);
  **radiation** is `*RADIATE` (emissivity, ambient), in absolute temperature whatever unit the
  person wrote (`*PHYSICAL CONSTANTS, ABSOLUTE ZERO=-273.15`, σ = 5.670374419e-8 W/(m²·K⁴),
  CODATA 2018). Each radiating face sees only the surroundings; cavity radiation is not offered.
- **A fixed temperature** is `*BOUNDARY` on degree of freedom 11 of the faces' nodes.

Properties are constant: conductivity, specific heat and expansion are the material's values at
the temperature the library quotes them (MIL-HDBK-5J reads them at 70 °F), and a film coefficient
is as entered (Loadpath does not work it out from the air's flow yet). Bodies that touch conduct
perfectly across their shared faces: there is no contact conductance.

**Heat balance.** The heat through every boundary is worked out from the solved temperatures,
not read from the solver's claim (`packages/solver-calculix/src/heat-flows.ts`): convection
∫ h (T − T∞) dA and radiation ∫ εσ(θ⁴ − θ∞⁴) dA over the faces with the same 7-point rule; a fixed
temperature's heat from the heat CalculiX prints for its nodes (`*NODE PRINT … RFL`), less any heat
applied on those nodes (ccx prints a held node's internal heat, as it prints RF for a supported
node) and plus the film and radiation heat at those nodes, which the printed heat leaves out (a
fin read 0.8% apart without it); heat in as applied. In a steady state the heat in equals the heat out. The mismatch, as a
share of the larger, must be at most 0.1% to pass; up to 1% warns; beyond, the run is refused and
no temperatures are shown. A boundary written on the wrong faces shows up here, because the
integral runs over the faces the study names and CalculiX solved the faces the deck named.

**No heat path.** Heat going in with no face held at a temperature and nothing to carry it out
(convection, radiation, a negative flux) has no steady state: its temperatures have no unique
answer, the thermal analogue of a part nothing holds. `study.check` refuses it before the run
(`NoHeatPath`).

**Convergence.** After the first solve, the part is meshed again with the elements around the
hottest point halved (a ball of four local element sizes) and solved again. The hottest point's
rise above the coldest boundary temperature, and each boundary's heat as a share of the heat in,
must move by at most 2% (pass); up to 5% warns; beyond fails ("Not trusted"), with a mesh
refinement around the peak as the fix. The reported numbers come from the refined mesh.

**Verdict.** With a temperature limit (`maxTemperature`) the hottest point holds or fails against
it; without one the verdict reports the peak. The summary lists the heat through each boundary
item (W, positive into the part) and the balance.

The benchmarks `plane-wall-conduction`, `cylinder-wall-conduction` and `fin-convection` check the
temperatures and the heat through the part against Incropera et al., _Fundamentals of Heat and
Mass Transfer_, 7th ed. (2011), §3.1, §3.3.1 and §3.6.2 (Table 3.4), the temperature within 2% of
the case's temperature span (°C has an arbitrary zero, so a share of the value itself would mean
nothing) and the heat within 2%.

## Temperatures over time (transient thermal studies)

A transient study starts the part at one temperature and solves `*HEAT TRANSFER` over a duration.
Loadpath chooses the increments itself and runs each fixed (`DIRECT`): knots at the duration halved
twelve times (heating is fastest at the start) and wherever a load's time profile turns, at least
four increments between knots and none longer than a fortieth of the duration. Every increment is
written, so:

- **Energy balance.** CalculiX's heat step is implicit Euler, so over a run the heat stored,
  ∫ ρ c (T_end − T₀) dV (exact for the quadratic field with the 4-point rule), equals the sum of
  each increment's boundary heat times its length. Loadpath sums both from the field: within 1%
  passes, 3% warns, beyond refuses. On the lumped bar of `heat.test.ts` the two agree to 2e-8. CalculiX's printed heat at a held node leaves out the heat that node's row stores (and the film there), so those are counted back into the boundary holding it; a face stepped suddenly to a new temperature still reads about 0.4% apart on a coarse mesh, from its first increments.
- **Time step.** The run is solved again with every increment halved, and the hottest point's
  history is compared at the first run's instants. The largest difference, as a share of how far
  the hottest point moved from the start, must be at most 1% (3% warns). A part that cools is
  judged on its fall as one that heats is on its rise.
- **Where it heads.** When heat can leave, one extra steady solve gives the temperature it settles
  at; the summary says how far the run got towards it, and when the hottest point reached 63% of
  its change (the time constant a person can compare across designs).

Heat loads may follow a time profile (`profile`, `*AMPLITUDE`, linear between points); convection
and radiation hold their values through the run. The verdict judges the whole history: the first
time the hottest point passes the limit, interpolated between increments. The benchmarks
`lumped-cooling` and `semi-infinite-step` check the history and the field against Incropera §5.1
to §5.2 (lumped capacitance) and §5.7 (the semi-infinite solid).

## Thermal stress

A static step takes temperatures (`packages/solver-calculix/src/parts/temperature.ts`): stress-free
at a reference (`*INITIAL CONDITIONS, TYPE=TEMPERATURE`), loaded with one uniform temperature or a
value per node (`*TEMPERATURE`), with `*EXPANSION` about the reference, so the thermal strain is
α (T − T_ref) (manual §7.57). A static study takes one uniform temperature
(`load.add {kind: "temperature"}`); a buckling study refuses it, since CalculiX has no thermal load
in a buckling step.

A thermal stress study runs the static pipeline with every stress solve loaded by a heat solve on
its own mesh, the singularity check's refined mesh included, so the refined stresses have
temperatures solved there rather than interpolated, and singularity exclusion, convergence and the
safety factor apply exactly as to any static result. The final mesh's heat balance is judged
first: a failed balance refuses the stress. The verdict is static's, failing too when the hottest
point passes the temperature limit. The benchmarks `bar-fixed-ends-thermal` (σ = −E α ΔT) and
`cylinder-radial-gradient` (the hollow cylinder with a logarithmic temperature, plane strain) check
the stress against Timoshenko and Goodier, _Theory of Elasticity_, 3rd ed. (1970), ch. 13.

## Springs, rigid links and bolts

A connector joins faces without modelling the part between them
(`packages/solver-calculix/src/connectors/`). Each of its ends holds the faces it is on rigid: for
every node there, u = u_R + θ × (x − x_R), written as linear equations on a reference point R
and a rotation θ. That stiffens those faces, so the stress at the edge of a held face is a
singularity of the model, excluded from the peak and named ("the edge of Bolt-1's head").

- **Spring**: an axial, shear, bending and torsion stiffness between the two ends, acting at the
  midpoint of their centres, so a shear spring makes no stray couple.
- **Rigid link**: its faces move as one rigid piece.
- **Bolt** (metric, ISO property classes 8.8, 10.9, 12.9 and A2-70, without preload): one per
  stack of holes that line up, a beam of the bolt's nominal diameter from the head's bearing ring
  to the nut's (each out to 0.45 × the hex's width across flats). CalculiX keeps a beam end's
  rotations only at a "knot", so each end has a short free stub that makes it one (without it, a
  bolt in bending would be held by nothing and nothing would say so). The shank does not touch
  its hole: shear reaches the plates through the head and nut, as a clearance bolt's would only
  after it slipped.

What a connector carries is read from the forces CalculiX reports at its faces' nodes, the force
each body actually receives. A bolt's tension is the head's force along the axis (positive
pulled), its bending moment the larger of the two ends', and its stress σ = F / A_s + 32 M / (π
d_s³), with A_s the ISO 898-1 stress area and d_s the diameter of a bar of that area. Its safety
factor is the class's proof stress over σ (A2-70: its 0.2% stress, as ISO 3506-1 gives no proof
stress). A bolt pushed instead of pulled is not judged: a real joint's plates carry that. A bolt
weaker than the part governs the verdict.

The `connectors` check holds each connector to passing on what it takes: its ends' forces and
moments must cancel within 0.1%, and a spring's force must equal its stiffness times its
stretch, to the precision the solver prints. Each body's balance counts the forces its connectors
pass it.

What a simplified bolt cannot tell you: the stress in the plates right under the head or nut,
thread stresses and stripping, fatigue, bearing on the hole after slip, and anything that depends
on preload (separation, slip, the joint's load factor), which comes with preload in a later build.
The benchmarks `bolted-tee-pull`, `bolted-lap-shear`, `bolt-axial-stiffness` and `bolt-pattern`
check its forces against statics and its stretch against FL/(EA); `bar-spring-series`,
`spring-torsion` and `two-cantilevers-rigid-link` check springs and rigid links.

## Result plots

Every plot is one model (`plotModel`, `packages/viewport/src/plot.ts`) that the app and the
headless PNG renderer both draw, with its per-field rules in one table
(`RESULT_FIELD_PRESENTATION`, `packages/viewport/src/fields.ts`).

- **Deformation scale.** Automatic draws the largest displacement as 8% of the part's
  bounding-box diagonal; true scale is ×1; any factor above 0 can be set (`view.set { deformed }`,
  `results.render { deformed }`, `loadpath render --deformed`). The legend always states the
  factor and how it was chosen, e.g. "Deformation ×120, automatic". The undeformed outline
  (`undeformed: true`) draws the part's CAD edges at rest over the deformed shape, never hidden by
  it.
- **Legend range.** Automatic spans the trusted values. "limit" ends a stress scale at yield (P1
  and P3 run from −yield to yield) and a safety-factor scale at the target (or 1). A set min or
  max is kept per plot; values past either end are drawn in the out-of-range grey and the legend
  says so. Excluded singular regions stay hatched and out of the range whatever it is.
- **Principal stresses.** P1 and P3 are the largest and smallest principal stresses of the
  averaged nodal tensor. They are signed, so they use a diverging map centred on zero: red for
  tension, blue for compression. Singular regions are hatched as for von Mises.

## Section views

A section cuts the part with a plane and shows the inside of the wall: the side the plane's
normal points to is removed, and the cut face is coloured from the solved volume, not left
hollow. The plane can be square to an axis at a coordinate, slanted (any normal), through a
point, through the weakest spot the verdict names, or in the plane of a flat face. Section
through weakest spot puts the plane through that point with the cut face toward you.

On the cut face each value is read where the plane crosses an element edge: the two nodes of
the edge are blended by how far along it the plane passes. Each quadratic element is split into
eight linear pieces through its mid-edge nodes first, so a stress that varies across the wall
(Lamé's thick cylinder, checked in the tests within the stress tolerance) is followed inside the
element, not only at its corners. Listing values on a section gives one row per such point, and a
probe clicked on the cut face blends the same nodes, so the picture, the list and the probe agree.
A point is trusted only when both nodes of its edge are; inside an excluded singular region the
cut face is hatched as the surface is. The section is drawn on the undeformed part.

## Comparing two runs

Loadpath keeps the run before the last one, so you can see what a change did. Compare with
previous run shows both runs side by side through one camera and on one colour scale: the scale
spans the lowest and highest values of both runs (or the range you set, for both), so the same
colour means the same stress in each picture. Under each picture is that run's verdict and its
peak; above them, one sentence says what changed, for example "Fails before, holds now: safety
factor 0.9 → 1.6 (+78%)". Percentages are (new − old) / |old|.

The difference plot shows this run minus the previous one at each node, red where the value
rose and blue where it fell, with zero in the middle of the scale. It is drawn only when both
runs used the same mesh, node for node: values at different nodes cannot be subtracted honestly,
and interpolating one mesh onto the other would add its own error. Change the mesh and Loadpath
says so and offers the side-by-side view instead. Where either run's stress is excluded as a
singularity, the change is hatched too.

Only one earlier run is kept. Opening another study drops it, and a run too large to keep twice
(over 256 MiB of result fields) keeps only its numbers: the sentence and the peaks still compare,
the pictures do not.

## Sweeps of a load

A sweep runs the study once per value of one item field. When the study is linear static, has
one load, and only that load's magnitude changes (k times the value of a run already made),
every displacement, strain and stress is k times that run's, so the sweep scales the run instead
of solving again: stresses and displacements times k, the safety factor divided by k, the verdict
judged again on those numbers. The mesh is the same, the hot spots are picked by stress relative
to the peak and the median, and each spot's growth on the refined mesh is a ratio, so the
singularity and convergence checks come out as they did. A value the study's up-to-date run
already has is that run. Anything else is solved: a second load (it would stay as it is), an
enforced displacement or a remote support, contact, a centrifugal or temperature load (not
proportional to their value), a field other than a load's magnitude, or a run whose safety factor
sat at its cap. The sweep's reply says which values were scaled and from which run
(`packages/study/src/linear-scale.ts`, `packages/session-core/src/sweep-scale.ts`). On the
cantilever a scaled row and a solve of the same value agree to about 1e-6 of each number.

## Results files to share

Export writes the last run for people without Loadpath, in one of three files.

The 3D viewer is one HTML page that opens offline in any browser: the part with its stress,
displacement and safety factor plots, the same legend, notes and Max/Min marks as the app, and
the verdict with its quality. Its numbers are for looking, not for measuring: positions are
stored to 1/65,535 of the part's size, colours to 1/65,535 of the scale and displacements to
1/32,767 of the largest, so a picture in it matches the app's to the eye. The legend's numbers
and the verdict are written in full, as the app writes them.

The VTU file is for ParaView and other VTK tools, at full precision: the solved mesh of quadratic
tetrahedra, with displacement (a vector and its size), von Mises, principal stresses and the
safety factor averaged at the nodes, each element's own von Mises at its nodes (the largest where
elements meet, as Element values shows), the error estimate, and `trusted`, which is 0 inside an
excluded singular region. Values there are written as solved; it is up to the reader to leave
them out, as Loadpath does.

The animation is a looping GIF of one plot as the part deforms, from rest to the deformation
the legend states and back, in 24 frames drawn by the same renderer as the pictures in a report.

## Why your numbers may differ from another tool

Two correct analyses of the same part can report different peaks. The usual reasons:

- **Averaging.** Loadpath reports nodal stresses extrapolated from integration points and averaged
  across elements, as CalculiX writes them. Commercial tools often let you show unaveraged
  (element) stresses or use a different recovery scheme; at a concentration on a coarse mesh,
  unaveraged peaks are typically higher. Compare averaged with averaged, or switch Loadpath's
  stress plot to "element" to compare unaveraged with unaveraged.
- **Element order.** Loadpath always uses quadratic tetrahedra. A tool set to linear ("draft")
  tetrahedra will be stiffer and give lower displacements and different stresses, sometimes by a
  lot in bending.
- **Load distribution.** A force on a face here is a uniform traction distributed consistently;
  some tools divide the force equally among the face's nodes, which puts different forces near the
  edges. Bearing loads here are a cosine pressure over the loaded half of the hole; other tools use
  sinusoidal or parabolic profiles or contact with a pin. Remote loads here are distributing
  (the faces deform freely); a rigid connection stiffens the faces and moves stress around.
- **Mesh.** A different mesh gives a different number wherever the stress has not converged, and
  any number at all at a singularity. Loadpath excludes singular regions from its peak; a tool that
  does not will report a larger, mesh-dependent peak at a sharp corner or support edge. Before
  comparing, refine both until the peak stops changing, and compare at the same point away from
  singular edges.
- **Supports.** A fixed face is perfectly rigid in both tools, but "pinned" or "sliding" supports
  are defined differently between tools; check what each one holds.

When the numbers differ and you need to know which is right, use a case with a closed-form
answer. Loadpath's own cases, with sources and tolerances, are in
[benchmarks/REPORT.md](../benchmarks/REPORT.md). Each is held to two checks: its reference
tolerance, on every platform, and a tight band around the value frozen for that platform, so an
upgrade of CalculiX or Gmsh that moves a result by a fraction of a percent fails until someone
accepts the new value with a reason ([benchmarks/README.md](../benchmarks/README.md)).
