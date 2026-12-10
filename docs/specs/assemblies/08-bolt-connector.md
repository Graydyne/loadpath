# 08 · Bolt connectors (without preload)

PARITY row: **CN-7**. PRD: M9 ext. Wave 2, W2-connect.

**Status: revised after spike `beam-rotation-equation` (failed as specced).** ccx 2.24 refuses a
B31 with `SECTION=CIRC` ("linear beam element with circular cross section. Please use quadratic
elements") and a B31 `PIPE` ("can only be used for B32R"). A B32 `CIRC` shank runs, but its end
node's dofs 4 to 6 in `*EQUATION` are silently dropped: ccx honours rotational equation terms only
at a "knot" (`gen3dmpc.f`), and a beam end is no knot by itself, so the spike's tip moved 0.94 mm
instead of 0.085 and twisted 3.5e10 rad, with no error or warning. A B32 `CIRC` shank with a short
free stub at each end node, which forces the knot, passes: tip displacement −0.67%, tip rotation
−0.59%, twist +2.2% against Euler–Bernoulli (`benchmarks/spikes/assemblies/beam-rotation-equation/`).
Section 6 uses that route.

## 1. Goal and user story

- **Maya** imports a bracket and a base with four through-holes that line up. Loadpath proposed
  "Proposed bolts: four holes in the bracket line up with four in the base." She confirms, picks
  M8 grade 8.8, and runs. The Connectors table reads "Bolt-3: 2.1 kN tension, 0.4 kN shear,
  safety factor 6.8", and the verdict names the governing bolt when a bolt is the weakest spot.
- **The agent** confirms with the proposal's fix, or sends
  `connector.add {kind: "bolt", through: "hole3", size: "M8"}` per bolt (or `through` naming a
  pattern of holes, which adds one bolt per coaxial stack), and reports each bolt's force from
  `results_summary`.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                                            | Loadpath                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The user picks the hole edges on each part, types head and nut diameters, a bolt diameter, a material, and chooses whether the connector is "rigid" or "distributed" at each end. | The bolt is found from coaxial holes; its size comes from the hole (the largest standard metric size that fits with clearance), its head and nut contact area from the size's standard across-flats, its grip from the geometry. The user can change size and grade, nothing else. |
| The bolt check is a separate result tool, often against tensile strength.                                                                                                         | Every bolt's tension, shear, bending and safety factor (against the grade's proof strength) is in the summary and the verdict, and the bolt can be the governing item.                                                                                                             |

Published basis for modelling a bolt as a beam between rigid spiders: Kim, Yoon and Kang compare
a solid bolt, a coupled bolt, a spider bolt and no bolt, and find the spider bolt close to the
solid one for joint stiffness at a fraction of its cost (_Applied Mathematical Modelling_ 31
(2007) 895–911, doi:10.1016/j.apm.2006.03.020). The stress in the clamped plates right at the
head is not reproduced by any of the simplified bolts; Loadpath says so (section 7).

## 3. Contracts

`ConnectorBoltSchema` (spec 00). This spec adds the size and grade tables in
`packages/contracts/src/bolts.ts`, each a public standard value (ISO 261 coarse pitch, ISO 898-1
for strength, ISO 4017/4032 across-flats); every row is checked against the standard before it
is published (PARITY rule on cited numbers):

```ts
export const BOLT_SIZES = ["M3", "M4", "M5", "M6", "M8", "M10", "M12", "M16", "M20", "M24"] as const
export const BOLT_GRADES = ["8.8", "10.9", "12.9", "A2-70"] as const
export const BOLT_SIZE: {
  readonly [S in BoltSize]: { d: number; pitch: number; acrossFlats: number }
}
//  M8: { d: 8, pitch: 1.25, acrossFlats: 13 }   stress area A_s = π/4 (d − 0.9382 p)², ISO 898-1
export const BOLT_GRADE: {
  readonly [G in BoltGrade]: { E: number; nu: number; proof: number; yield: number }
}
//  "8.8": proof 580 MPa, yield 640 MPa (d ≤ 16 mm; 600 and 660 above)
```

`through`: a selector resolving to cylindrical faces of one or more coaxial stacks of holes
(spec 02's coaxial grouping). Refused with `HolesNotCoaxial` when a stack's axes differ by more
than 0.5° or 0.05 mm, and with `InvalidCommand` when the chosen size is larger than the smallest
hole. `into`: a tapped hole (a cylinder, possibly threaded in CAD as a plain bore) in the last
body instead of a nut.

Summary `connectors[]` rows for bolts fill `axial`, `shear`, `moment`, and `safetyFactor`;
plus `bolt: { size; grade; stress: number /* MPa, axial over A_s plus bending */; proof: number }`.

## 4. Study model and file format

Connector items. A bolt over a pattern of N stacks is one item ("Bolts ×4") with one result row
per stack, so the tree does not fill with copies and editing size changes all four.

## 5. Mesher

The head and nut bearing areas are annuli on the outer faces around each hole: inner radius =
hole radius, outer radius = 0.45 × across-flats, clipped to the face. They are imprinted as
patches by the existing `imprint.py` disc-patch code (an annulus is a disc patch minus the hole
it already surrounds), shared with the loads spec's bearing and remote loads (README interface
I6). Because imprinting changes the mesh, bolt patches are part of the import's imprint list,
not of connection settings: a bolt proposal imprints its annuli on import, so confirming or
removing a bolt never changes face ids (spec 01 invariant). A tapped hole's `into` face is the
whole bore.

## 6. Solver deck

`packages/solver-calculix/src/connectors/bolt.ts` replaces spec 07's stub:

- Two spiders (spec 07 `spider.ts`): head annulus (all dofs) and nut annulus or tapped bore (all
  dofs).
- The shank is a **B32 beam** (one element, end, middle and end nodes) from the head spider's
  centre to the nut spider's centre (the grip length), `*BEAM SECTION, SECTION=CIRC` with the
  nominal diameter d on the data line twice (the two axis lengths of the ellipse, "8., 8." for
  an M8, not the radius), the grade's E and ν, and a direction normal to the axis on the next
  line. A linear B31 is refused with a circular section, and a B31 `PIPE` too (spike).
  CalculiX expands B32 into C3D20R elements (B31 would be C3D8I).
- **A knot at each end.** The beam's end nodes are tied to each spider's reference node (dofs 1
  to 3) and rotation node (beam dofs 4 to 6 equal Θ's dofs 1 to 3) by `*EQUATION`. ccx honours
  equation terms on dofs 4 to 6 only where the node is a knot (`gen3dmpc.f`: `rig(node)` set);
  elsewhere it maps them onto an expanded node's translations and the rotation is lost without a
  word. A knot forms where a node is expanded more than once (`gen3dnor.f`: elements of different
  thickness, section, normal or type meet), never at a lone beam end, and in a static step a
  rotational `*BOUNDARY` or moment makes a mean-rotation MPC instead. So each end node gets a
  **stub**: one B32 element 1 mm long, half the shank's diameter, from the end node across the
  axis, its far end free and unloaded. It carries nothing (the spike's tip moved the same with a stub
  along the axis or across it) and makes the end a knot. The knot also spreads the end forces over the section rigidly:
  without it a B32 bar pulled at its end node is 27% too soft at two elements and 79% at eight
  (the force lands on one expanded node), with it 0.8%.
- Spike results with the stub (shank 100 mm, d = 8, tip load 10 N at 5 mm and torque 1000 N·mm):
  tip displacement 0.08429 against 0.08487 mm, rotation 1.2950e-3 against 1.3026e-3 rad, twist
  3.1478e-3 against 3.0789e-3 rad. The expanded circular section is 2.2% soft in torsion; bolt
  torsion is reported, never judged, so that stands with a note in the code.
- The SPRING2 stand-in this section held in reserve (axial EA/L, torsional GJ/L, shear 12EI/L³,
  bending EI/L) is not needed; it would lose the shear–bending coupling.
- Bolts do not touch the hole walls (clearance holes): no contact is written for the shank. A
  bolt that carries shear transfers it through the bearing annuli, as a fitted bolt would not.
  The verdict says so when shear dominates (section 7).

```text
** Bolt-3 (M8, 8.8): head spider R=50011/Θ=50012, nut spider R=50013/Θ=50014
*NODE
50015, 40., 20., 12.
50016, 40., 20., 0.
50017, 40., 20., 6.
50018, 40.5, 20., 12.
50019, 41., 20., 12.
50020, 40.5, 20., 0.
50021, 41., 20., 0.
*ELEMENT, TYPE=B32, ELSET=EB3
60011, 50015, 50017, 50016
** knot stubs: 1 mm across the axis from each end node, free, half the diameter
*ELEMENT, TYPE=B32, ELSET=EB3K
60012, 50015, 50018, 50019
60013, 50016, 50020, 50021
*MATERIAL, NAME=BOLT88
*ELASTIC
2.10000000000e+05, 3.00000000000e-01
*BEAM SECTION, ELSET=EB3, MATERIAL=BOLT88, SECTION=CIRC
8., 8.
1., 0., 0.
*BEAM SECTION, ELSET=EB3K, MATERIAL=BOLT88, SECTION=CIRC
4., 4.
0., 0., 1.
*EQUATION
2
50015, 1, 1., 50011, 1, -1.
2
50015, 4, 1., 50012, 1, -1.
** … dofs 2, 3, 5, 6 and the nut end likewise
*EL PRINT, ELSET=EB3
S
```

Bolt forces come from the beam end node displacements and rotations with the beam's own
stiffness (Loadpath computes them). The spike did not try `*SECTION PRINT` on the expanded
section; until a test shows it is usable, there is no ccx cross-check, and the
`bolt-axial-stiffness` case below holds the axial force to 1%.

## 7. Results and verdict

- Rows per bolt: tension (positive), shear, bending moment, and stress σ = F/A_s + 32M/(π d_s³)
  with d_s the stress-area diameter, against the grade's proof strength. Safety factor = proof /
  σ. The bolt is a candidate for the governing item: "Weakest is the top-left bolt: tension 6.1
  kN, safety factor 1.4."
- A bolt in compression (its plates pushed together by the load) carries nothing in a real joint
  without preload: rows show "in compression: the plates carry this, not the bolt" and the bolt
  is not judged.
- When shear on a bolt exceeds its tension and there is no preload: a note, "Bolt-3 carries
  shear through its head and nut only; a real clearance bolt would slip until the shank bears on
  the hole. Add a preload so friction carries it, or model the shank in contact."
- **Plate stress at the head** comes from a rigid spider: the edge of each annulus is a boundary
  for the singularity classifier ("the edge of the bolt head"), and stress there is excluded with
  that reason, never reported as the peak.
- `connectors` check (spec 07) covers bolts; `bodyBalance` counts bolt forces.

## 8. UI

- Connector panel, Bolt card: Holes (selection box; a click on a hole picks its stack), Size
  (select with the sizes the hole fits; the default is the largest that fits), Grade (select,
  8.8 default). Preload appears in spec 09.
- Viewport: a bolt glyph along the axis (a line with two short bars at the head and nut faces),
  `--connector` token. Hovering a Connectors-table row highlights that bolt.
- Verdict details: Connectors table gains Size and Safety factor columns for bolts.

## 9. Verification

| Case                   | Setup                                                                                                                                                                | Reference                                                                                                              | Tolerance             |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `bolted-tee-pull`      | A tee bracket bolted to a fixed base by two M8 bolts symmetric about the load line, pulled 10 kN along the axis; plates free (spec 04) so the bolts carry everything | Statics: each bolt carries 5 kN tension; σ = 5,000/36.6 = 137 MPa (A_s for M8 is 36.6 mm²)                             | 0.5% force, 1% stress |
| `bolted-lap-shear`     | Two plates overlapped and joined by one M10 bolt, plates free, pulled apart in plane by 4 kN                                                                         | Statics: bolt shear = 4 kN; bolt bending moment = shear × half the grip (antisymmetric bending of a double-fixed beam) | 0.5% shear, 5% moment |
| `bolt-axial-stiffness` | One M12 bolt through a 40 mm grip, its two plates replaced by near-rigid blocks, axial pull                                                                          | δ = FL/(E·A_d), the shank alone (series with nothing)                                                                  | 1%                    |
| `bolt-pattern`         | Four bolts on a square 80 mm pattern, a moment about one axis                                                                                                        | Statics: forces ±M/(2 × 80) on the two rows (with the plates free and rigid-ish)                                       | 2%                    |

## 10. Tests and the guard

- Contracts: every size and grade has a row (the tables are mapped types, so a missing one does
  not compile); A_s from the ISO formula matches the published value per size within 0.1%.
- Study: holes not coaxial refused; a size larger than the hole refused; a pattern gives one item
  with N rows; re-import keeps the bolts on their holes.
- Solver: bolt deck text; beam section (B32, CIRC, diameter twice); a knot stub at both end
  nodes; equations; forces from end displacements match a hand computation for a one-element
  test.
- **Guard (the bug class: an equation term ccx drops without a word).** The deck writer refuses
  an `*EQUATION` term on dofs 4 to 6 of a beam node that has no knot stub (a type: the end node
  of a written shank is a `KnottedBeamNode`, made only by the function that also writes the
  stub). The spike stays in `benchmarks/test/spikes-assemblies.test.ts`.
- Server: the head annulus edge is excluded as singular; a bolt in compression is not judged.
- **Guard (the bug class: a connector whose numbers depend on an unchecked table value).** The
  bolt tables live only in `bolts.ts`, each row carries a `source` string naming the standard
  clause, and a test fails if any row has none.

## 11. Files touched and owned

Owns: `packages/contracts/src/bolts.ts` (new); `packages/solver-calculix/src/connectors/bolt.ts`;
bolt rows in `apps/server/src/pipeline/connectors.ts` (a function in the file spec 07 owns);
bolt proposals in `packages/study/src/connections.ts` (one function, coordinated with spec 02);
annulus imprints in `packages/mesher-gmsh/python/imprint.py` (coordinated with the loads spec);
the Bolt card and glyph; the benchmark cases.

## 12. Dependencies and effort

Depends on 07 and spike `beam-rotation-equation` (ran: failed as first specced, passed with B32
and knot stubs, section 6); the proposals depend on 02. Parallel with 05
and 10. Blocks 09. Effort **M**.

## 13. Open questions

- Imperial sizes (#10, 1/4", 3/8" UNC, SAE grades): add in this spec or later?
- Should a bolt's shank also be in contact with its hole (fitted bolts), using spec 05? That
  turns every bolted study into a contact study; this plan leaves it as a later option.

## Built (M2, 2026-12-10)

Built without preload (a preload is kept on the item, and study.check and study.run refuse it in
plain words until spec 09 lands), with these differences:

- **Tables** (`packages/contracts/src/bolts.ts`): ISO 261 pitch, ISO 898-1:2013 Table 4 stress
  areas and Table 3 proof stresses (8.8 changes above 16 mm), ISO 4017/4032 across-flats, ISO 273
  clearance holes, ISO 3506-1 for A2-70 (whose limit is R_p0.2, as the standard gives no proof
  stress), E and ν from EN 1993-1-1 §3.2.6 and EN 1993-1-4. The rows were checked against
  secondary sources; nobody on this lane holds the paid standards, so a check against them is
  still owed.
- **A size fits a hole** when the hole is larger than the bolt and no larger than ISO 273's coarse
  clearance for it (a larger hole needs a washer, refused in words).
- **Bolt forces come from ccx's RF at the head and nut spiders' nodes**, not from the beam's
  stiffness times its end motions; the stretch (head to nut) comes from the spiders' printed
  motion. `*SECTION PRINT` stays untried.
- **Bearing rings are imprinted at mesh time** from the bolt items, as supports' patches are, not
  at import; the mesher's imprint gained an annulus shape, and pieces of two coplanar faces (a
  flange top split by a web) are now told apart by each face's box.
- **`into` (a tapped hole) is refused** in words for now.
- **Benchmarks**, all through the product path: `bolted-tee-pull` 0.002% on each bolt's tension;
  `bolted-lap-shear` 0.000% shear, 0.000% bending, with the pull applied at mid-grip height so
  statics fixes the antisymmetric moment; `bolt-axial-stiffness` +0.99% stretch against FL/(EA_d)
  (the expanded section's known softness, at the edge of the 1% gate), tension and stress
  0.000%; `bolt-pattern` −1.4% within 2% (the bolts' own bending takes a little of the moment).
  The 137 MPa stress of the tee case moved to the axial case: the tee's flange rotates and bends
  its bolts, which the spec's pure-tension stress leaves out. The blocks of the axial case are
  1,000 GPa, the stiffest a material Loadpath accepts.
- **Pending reference case** `kim-yoon-kang-2007`: Kim, Yoon and Kang, "Finite element analysis
  and modeling of structure with bolted joints", _Applied Mathematical Modelling_ 31 (2007)
  895–911, doi:10.1016/j.apm.2006.03.020, compare a solid, a coupled, a spider and a no-bolt
  model of bolted structures against tests, with pretension and contact between the parts. Its
  setup needs specs 05 and 09, so it is pending, and its reference values are not written here:
  the paper's tables could not be read on this lane (the publisher's copy is paywalled), and no
  number is quoted from memory. Whoever builds it transcribes the setup and values from the paper
  and records where the simplified B32-and-spider bolt is expected to differ: stresses at and
  under the head, which no simplified bolt reproduces (section 2 above), while joint stiffness and bolt force should agree within a few percent.
