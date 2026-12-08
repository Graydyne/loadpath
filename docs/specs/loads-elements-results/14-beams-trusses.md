# 14 · Beams and trusses with section libraries (SB-5, SB-6)

Refines PARITY SB-5 and SB-6 (W5-beams). Effort **L**. Lane: elements, after 10 (independent of
11 to 13).

## 1. Goal and user story

- **Sam**'s welded tube frame (10's offer) becomes 14 members. Loadpath read each tube's section
  from its end face (40 × 40 × 3 square tube), joined the members where they meet, and kept his
  fixed feet and the 2 kN load on the top rail. He gets forces and moments per member in a second.
- **Priya** sketches a truss as lines in CAD, exports STEP (curves only), picks "Truss", and
  assigns a 20 mm round bar from the section list.
- **An agent** sends `{"cmd": "beam.set", "target": "all", "section": {"shape": "pipe",
"outer": "48.3 mm", "wall": "3.2 mm"}}`.

## 2. Legacy vs Loadpath route

Legacy: create a weldment or structural-member feature in CAD, export as beams, re-pick every
member, choose a section from a library or sketch one, set an orientation vector per member,
merge joints by tolerance, and work out which members are trusses.

Loadpath:

- **Sections from the geometry** when the members are solids (10): the end face gives area,
  second moments and principal axes exactly (OCC `getMass`/`getMatrixOfInertia` on the 2D face);
  the person never types Iyy.
- **Orientation from the geometry** too: the section's principal axes from the end face. For
  line geometry, a default "strong axis vertical" rule, then one `up` direction for the whole set,
  shown on the members as a small tick.
- **Joints found**: member ends within half a section depth of another member's axis join there
  (rigid by default, pinned for trusses).
- **Truss vs frame is one choice**, with a check: a truss with a mechanism (a square bay with no
  diagonal) is caught by a rank check of the equilibrium matrix before the solver, and the
  message names the bay.

## 3. Contracts

`contracts/src/commands/beam.ts`:

```ts
const L = LengthSchema
export const SectionSchema = Schema.Union([
  Schema.Struct({ shape: Schema.Literal("rect"), width: L, height: L }),
  Schema.Struct({ shape: Schema.Literal("round"), diameter: L }),
  Schema.Struct({ shape: Schema.Literal("pipe"), outer: L, wall: L }),
  Schema.Struct({ shape: Schema.Literal("box"), width: L, height: L, wall: L }),
  Schema.Struct({ shape: Schema.Literal("i"), width: L, height: L, web: L, flange: L }),
  Schema.Struct({ shape: Schema.Literal("channel"), width: L, height: L, web: L, flange: L }),
  Schema.Struct({ shape: Schema.Literal("angle"), width: L, height: L, thickness: L }),
  Schema.Struct({ shape: Schema.Literal("fromGeometry") }), // the end face (10)
  Schema.Struct({ shape: Schema.Literal("library"), id: Schema.String }), // "pipe-48.3x3.2"
]).annotate({ identifier: "Section" })

export const BeamSetSchema = Schema.Struct({
  cmd: Schema.Literal("beam.set"),
  target: Schema.Union([Schema.Literal("all"), SelectorSchema]), // members or curves
  section: SectionSchema,
  as: Schema.optionalKey(Schema.Literals(["beam", "truss"])), // default "beam"
  up: Schema.optionalKey(DirectionSchema), // default: the section's own axes, or +Z
  name: OptionalName,
}).check(Schema.makeFilter(sectionDimensionsValid)) // wall < outer/2, web < width …
```

Item kind `beam` (00). Errors: `BeamSectionInvalid` (dimensions impossible), `BeamNoOrientation`
(`up` parallel to a member: "The member along Z cannot use Z as up; give another direction").
Problem `TrussMechanism` (error, declared in 00's list).

Library: `contracts/src/sections/library.ts` lists nominal dimensions only (open question 1),
with each row's source.

Results: `results.list` and `results.probe` gain beam fields `N, V2, V3, T, M2, M3` (section forces,
15). MCP: `beam.set`'s name in `study_apply`'s command enum (00 §3.6).

## 4. Study file changes

v4 (10).

## 5. Mesher

`mesher-gmsh/python/mesh_beam.py`:

- Members from 10 (solids) give a centroid line from end face to end face. Curves from a STEP
  with no faces give the lines directly.
- Joints: snap ends to other members' axes within half a depth; split the other member there
  (`occ.fragment` on the lines).
- Mesh 1D with `Mesh.ElementOrder = 2` (3-node lines, which B32R and U1 both take), at least 4 elements per
  member and a size from the shortest member / 4.

## 6. Solver deck

Element and section per shape, by what CalculiX 2.24 supports (reader `beamsections.f` and
`beamgeneralsections.f`; element list `elements.f`):

| Section                                              | Element | ccx section card                                       |
| ---------------------------------------------------- | ------- | ------------------------------------------------------ |
| rect                                                 | B32R    | `*BEAM SECTION, SECTION=RECT` (expanded to C3D20R)     |
| round                                                | B32R    | `*BEAM SECTION, SECTION=CIRC`                          |
| pipe                                                 | B32R    | `*BEAM SECTION, SECTION=PIPE` (B32R only)              |
| box                                                  | B32R    | `*BEAM SECTION, SECTION=BOX` (B32R only)               |
| i, channel, angle, fromGeometry, library open shapes | U1      | `*BEAM SECTION, SECTION=GENERAL`: A, I11, I12, I22, It |
| truss (any section)                                  | T3D2    | `*SOLID SECTION` with the area                         |

B32R sections are expanded to bricks, so they give true section stresses at the corners. U1 is
a Timoshenko beam element (Luo, 2008, as cited in the ccx source) that is not expanded and takes
five section properties; ccx assumes its axis is through the centroid along principal axes with no
shear-centre offset. That is exact for I, box and pipe sections, and **not** for channels and
angles under transverse load, whose shear centre is off the centroid: they twist in reality. The
summary says so for those members ("A channel twists under this load; beam results leave the
twist out."). Stand-in: model those members as shells (11) when twist matters.

Section properties for U1:

- Standard shapes: closed forms (Young and Budynas, _Roark's Formulas for Stress and Strain_,
  8th ed., table A.1 for A and I; table 10.7 for torsion constants of thin-walled open and closed
  sections, It ≈ Σ b t³/3 open, 4A_m² t / s closed).
- fromGeometry: A, centroid, I11, I22, I12 from the end face's OCC properties; principal axes from
  the inertia matrix's eigenvectors; It by a Prandtl stress-function solve on a 2D Gmsh mesh of the
  end face (one small Poisson problem, ∇²φ = −2, J = 2∫φ dA; Timoshenko and Goodier, ch. 10),
  written in TS (a few hundred lines, no new dependency).

Joint and orientation: the beam's first section axis is given per element by the normal line on
`*BEAM SECTION` (manual: the direction of the 1-axis). Rigid joints are shared nodes; pinned truss
joints are T3D2 sharing nodes (trusses have no rotations).

```
*ELEMENT, TYPE=B32R, ELSET=M1
1, 1, 3, 2
*BEAM SECTION, ELSET=M1, MATERIAL=MAT, SECTION=PIPE
24.15, 3.2
0., 0., 1.
*ELEMENT, TYPE=U1, ELSET=M2
20, 10, 12, 11
*BEAM SECTION, ELSET=M2, MATERIAL=MAT, SECTION=GENERAL
1.639e3, 2.772e6, 0., 2.054e5, 1.8e4
0., 0., 1.
```

## 7. Results, verdict and trust impact

- Verdict for beam models: max combined stress from section forces (B32R: from the expanded
  stresses; U1: σ = N/A ± M2 c2/I22 ± M3 c3/I33 at the section's extreme fibres, plus τ from T and V)
  against yield, with "at member 7, 120 mm from the left joint".
- Singularity: joints are not stress points in a beam model (no stress concentration is modelled).
  The verdict says "Joint and weld stresses are not modelled: check welds separately."
- Buckling of slender members is not checked in a static study; the summary names members whose
  axial stress exceeds the Euler stress π²E/(KL/r)² with K = 1 ("member 3 may buckle: run a
  buckling study"), linking to the study-types buckling spec.
- Truss mechanism: `TrussMechanism` blocks the run (pre-solve).

## 8. UI

Setup row "Beams: 14 members" opening a panel: Section (shape + dimensions, or From the part, or
Library with search), Truss/Beam, Up. Viewport: members drawn as their real section extruded along
the axis (so it looks like the part), joints as small spheres, orientation ticks on hover.

## 9. Verification

- **`portal-frame`**: fixed-base portal, horizontal load at the top: base moments and sway by the
  slope-deflection closed form (Hibbeler, _Structural Analysis_); ±1 %.
- **`simple-truss`**: a Pratt truss under point loads: member forces by the method of joints; ±0.1 %.
- **`cantilever-i-beam`**: an I section via U1: tip deflection with shear, PL³/(3EI) + PL/(κGA);
  ±1 %.
- **`tube-frame-beam-vs-solid`**: the 6-member tube frame as beams and as solids: member-end
  moments within 5 %, peak deflection within 3 %.
- Mechanism: a square bay without a diagonal is refused with the bay named.

## 10. Tests

- `contracts/test/commands/beam.test.ts`: each shape's validity filter.
- `solver-calculix/test/sections.test.ts`: section properties of the standard shapes against
  Roark; fromGeometry on a rectangle equals the closed form to 1e-9; Prandtl J of a square within
  0.5 % of 0.1406 a⁴.
- `study/test/truss-mechanism.test.ts`.
- Server: the four cases.

## 11. Files touched and owned

`mesher-gmsh/python/mesh_beam.py` and wrapper, `contracts/src/commands/beam.ts`,
`contracts/src/sections/`, `solver-calculix/src/parts/beams.ts`, `solver-calculix/src/sections.ts`,
`solver-calculix/src/prandtl.ts`, `study/src/kinds/items/beam.ts`, `study/src/truss-check.ts`,
web beam panel and viewport member drawing.

## 12. Dependencies and effort

After 00 and 10. **L**.

## 13. Open questions

1. Section library contents: nominal dimensions of standard shapes (EN 10365, ASTM A500 tube, AISC
   shapes) are facts, but the published tables are copyrighted and the AISC shapes database has
   its own terms. Proposed: ship parametric shapes only, plus a small library of common round and
   square tubes whose dimensions come from manufacturers' public catalogues, cited per row. Agree?
2. Pinned joints in frames (some members pinned at one end): needed now, or later as a
   per-joint toggle?
