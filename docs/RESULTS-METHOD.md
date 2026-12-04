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
  `auto` and `medium` ×1, `fine` ×0.5. You can also set a size in mm.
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
von Mises values themselves, and it does not use a patch-recovery scheme of its own.

Every reported stress peak, plot range and safety factor is taken from these averaged nodal
values on the part's outer surface nodes (corner and midside), excluding singular regions (below).
CalculiX's raw integration-point stresses are also read (`*EL PRINT`), but only as a per-element
diagnostic; no reported number comes from them.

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
  perpendicular to the hole axis; if the selected faces cannot carry the force with pressure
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
   order, keeping up to 3 spots. A spot must exceed both 30% of the peak and 1.1 × the median
   surface stress, must be at least 4 element sizes from another spot, and only one spot may sit
   on each sharp edge or support/load boundary.
2. **Refine and solve again**: the smallest face each spot lies on is re-meshed at half the local
   element size, and the whole model is solved again. The second mesh may have at most twice the
   first one's nodes; spots that do not fit are reported as unchecked.
3. **Compare**: within 1.5 local element sizes of each spot, the peak von Mises on the two meshes
   is compared.
   - Growth of 10% or less: **converged**.
   - Growth above 10% at a sharp concave edge, or at the boundary of a supported or loaded face:
     **singularity**. Every node within 1.5 element sizes of that whole edge or boundary is
     excluded from the trusted results, because a singular edge is singular along its length.
   - Growth above 10% anywhere else: **not converged**. It stays in the results, and the
     convergence check warns.

Reported numbers come from the second, refined mesh when it ran. Excluded regions are hatched in
plots and listed with the reason and a fix (add a fillet, pin the fastener, spread the load). If
every hot spot is singular, there is no trusted peak and no safety factor, and the verdict says so
instead of showing a number.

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
- **Convergence**: the trusted peak von Mises on the first mesh is compared with the trusted peak
  on the refined mesh, with singular regions excluded from both the same way. A change above 10%,
  or any hot spot classified as not converged, warns and suggests a finer mesh. This is a local,
  one-step check around the hot spots, not a full mesh-convergence study.
- **Singularities**: lists every excluded region and any hot spot left unchecked.
- **Solver**: any warning CalculiX printed is shown, and the result reads as trusted with caveats.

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

## Why your numbers may differ from another tool

Two correct analyses of the same part can report different peaks. The usual reasons:

- **Averaging.** Loadpath reports nodal stresses extrapolated from integration points and averaged
  across elements, as CalculiX writes them. Commercial tools often let you show unaveraged
  (element) stresses or use a different recovery scheme; at a concentration on a coarse mesh,
  unaveraged peaks are typically higher. Compare averaged with averaged.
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
[benchmarks/REPORT.md](../benchmarks/REPORT.md).
