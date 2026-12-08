# 08 · Bolt connectors (without preload)

PARITY row: **CN-7**. PRD: M9 ext. Wave 2, W2-connect.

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
- The shank is a **B31 beam** from the head spider's centre to the nut spider's centre (the grip
  length), `*BEAM SECTION, SECTION=CIRC` with the nominal diameter d (shank stiffness) and the
  grade's E and ν, and a direction normal to the axis on the data line.
- The beam's end nodes are tied to each spider's reference node (dofs 1 to 3) and rotation node
  (beam dofs 4 to 6 equal Θ's dofs 1 to 3) by `*EQUATION`. CalculiX expands B31 into C3D20R
  elements and rotational dofs through a "knot"; spike `beam-rotation-equation` must show that
  these equations carry bending and torsion before this spec is built. **If it fails**, the
  stand-in is SPRING2 elements between the spiders with the beam's axial EA/L, torsional GJ/L,
  shear 12EI/L³ and bending EI/L stiffnesses (diagonal terms of the Euler–Bernoulli beam matrix),
  and the verification tolerances below are rechecked; the shear–bending coupling of a real beam
  is then lost, which overstates the shear stiffness of a long bolt by up to a factor of 4.
- Bolts do not touch the hole walls (clearance holes): no contact is written for the shank. A
  bolt that carries shear transfers it through the bearing annuli, as a fitted bolt would not.
  The verdict says so when shear dominates (section 7).

```text
** Bolt-3 (M8, 8.8): head spider R=50011/Θ=50012, nut spider R=50013/Θ=50014
*NODE
50015, 40., 20., 12.
50016, 40., 20., 0.
*ELEMENT, TYPE=B31, ELSET=EB3
60011, 50015, 50016
*MATERIAL, NAME=BOLT88
*ELASTIC
2.10000000000e+05, 3.00000000000e-01
*BEAM SECTION, ELSET=EB3, MATERIAL=BOLT88, SECTION=CIRC
4.
1., 0., 0.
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
stiffness (Loadpath computes them), cross-checked against the section forces ccx prints
(`*SECTION PRINT` on the expanded section, if the spike shows it is usable).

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
- Solver: bolt deck text; beam section; equations; forces from end displacements match a hand
  computation for a one-element test.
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

Depends on 07 and spike `beam-rotation-equation`; the proposals depend on 02. Parallel with 05
and 10. Blocks 09. Effort **M**.

## 13. Open questions

- Imperial sizes (#10, 1/4", 3/8" UNC, SAE grades): add in this spec or later?
- Should a bolt's shank also be in contact with its hole (fitted bolts), using spec 05? That
  turns every bolted study into a contact study; this plan leaves it as a later option.
