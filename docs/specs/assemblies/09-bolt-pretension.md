# 09 · Bolt preload

PARITY row: **CN-8**. PRD: M9 ext, H9. Wave 2, W2-contact.

**Status: revised after spike `pretension-beam` (failed as specced).** The preload itself works:
`*CLOAD` on the pretension node clamps the joint with exactly the preload, and
`*BOUNDARY, FIXED` holds it. But (1) the pretension equation joins the cut axially only: a side
load and a torque do not cross it, and ccx says nothing (the spike's tip moved 7e9 mm); (2)
without knots at the cut, the preload and the bolt's own forces land on one expanded node each,
and the joint's load factor came out 0.20 instead of 0.27 (bolt force after a 5 kN load 11,020 N
against 11,374). With knot stubs at both cut nodes (as spec 08 puts at the ends) and Loadpath's
own equations across the cut, both pass: bolt 11,369 N, joint 6,369 N (0.04% and 0.07%), and the
side load, rotation and twist through the cut within 2.1%
(`benchmarks/spikes/assemblies/pretension-beam/`). Section 6 uses that route.

## 1. Goal and user story

- **Maya** sets the four bracket bolts to a preload of 75% of their proof load (the default
  Loadpath offers, from the textbook rule). She runs. The verdict: "Holds: safety factor 1.6.
  The bolts keep the bracket clamped: the most loaded bolt goes from 16.0 kN to 16.9 kN, and the
  plates stay in contact." When she doubles the load, the verdict changes to "Fails: the bracket
  lifts off the base at the top-left bolt."
- **The agent** sends `connector.add {kind: "bolt", through: "hole3", size: "M8", preload:
"16 kN"}` (or `item.update` on an existing bolt), runs, and reports both the preload and the
  bolt force after loading, and whether the joint separates.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                                              | Loadpath                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The user enters a preload force or torque and a "friction factor"; the solver ramps it in a first step; whether the joint separated is something to find by probing contact status. | The preload is a force (or a percentage of the grade's proof load); torque-to-preload conversion is not guessed (the nut factor varies 0.1 to 0.3). Two steps are written by rule. The summary reports preload, bolt force after loading, the joint constant the model gives, and separation. |
| A preloaded joint with bonded plates is accepted, and its separation is never shown.                                                                                                | Preload needs the plates in contact to mean anything at separation. With bonded plates the run says, in the verdict, that separation is not modelled, and it computes the textbook separation load to compare.                                                                                |

## 3. Contracts

`preload` on `ConnectorBoltSchema` (spec 00) accepts a force ("16 kN") or a percentage of proof
load ("75%"), decoded at the boundary to a force with the size's A_s and grade's proof
strength. A preload above the proof load is refused ("16 kN is above the M6 8.8 proof load of
11.7 kN").

Bolt rows add `preload: number | null`, `forceAfterLoad: number`, `jointConstant: number | null`
(the share of external tension the bolt takes, C = ΔF_bolt / ΔF_external, from the two steps),
`separated: boolean | null` (null when the plates are bonded).

## 4. Study model and file format

None beyond the connector item.

## 5. Mesher

Spec 08's annuli. Nothing else.

## 6. Solver deck

Preload uses `*PRE-TENSION SECTION` (manual §7.106) with `ELEMENT=` on a beam element, which
CalculiX deletes and replaces with an equation through a pretension node, so that element
carries no stiffness. The bolt's shank (spec 08: B32, `SECTION=CIRC`) is therefore split at
mid-grip into two real B32 halves with a 0.1 mm B31 between them, the pretension element (the
manual asks for a B31 here; ccx deletes it before expanding the beams, so its section does not
matter, and even `CIRC`, refused on a real B31, is accepted on it). The normal is given on the
data line, from the first to the second node of the B31.

What the spike showed the deck needs besides that:

- **A knot stub at both cut nodes**, as spec 08 writes at the shank's ends (one free 1 mm B32 of
  half the diameter, across the axis). Without them the pretension force and the bolt's forces
  act on a single expanded node, a local load in a stubby shank that left the bolt's stiffness 32%
  low in the spike.
- **Loadpath's own equations across the cut.** ccx's pretension equation relates only the
  displacement along the axis a. For the cut's nodes lo (first) and hi (second), Loadpath writes
  two transverse equations and three rotational ones:
  - transverse: for each translation dof j other than m, the dof where |a| is largest,
    (1 − a_j²) Δu_j − Σ_(i≠j) a_j a_i Δu_i = 0 with Δu = u_hi − u_lo (that is, Δu has no part
    across the axis), hi's dof j the dependent term;
  - rotations: hi's dofs 4, 5, 6 equal lo's.
    ccx makes hi's dof m the dependent term of its own pretension equation (`pretensionsections.f`:
    the second node, the largest component of the normal), so the two never claim the same dof.
    The spike's shank lies along a global axis (the equations reduce to Δu_1 = Δu_2 = 0); a skew
    bolt's equations are derived, and a solver test on a skew shank checks them before the build
    ships.
    Rotation terms on dofs 4 to 6 count only because both cut nodes are knots (spec 08).

```text
*ELEMENT, TYPE=B32, ELSET=EB3A
60011, 50015, 50022, 50017
*ELEMENT, TYPE=B31, ELSET=EB3P
60012, 50017, 50018
*ELEMENT, TYPE=B32, ELSET=EB3B
60013, 50018, 50023, 50016
** knot stubs at the two cut nodes (and at the ends, spec 08), free, half the diameter
*ELEMENT, TYPE=B32, ELSET=EB3K
60014, 50017, 50024, 50025
60015, 50018, 50026, 50027
*BEAM SECTION, ELSET=EB3A, MATERIAL=BOLT88, SECTION=CIRC
8., 8.
1., 0., 0.
** (EB3B likewise; EB3K with 4., 4.)
*BEAM SECTION, ELSET=EB3P, MATERIAL=BOLT88, SECTION=RECT
8., 8.
1., 0., 0.
*PRE-TENSION SECTION, ELEMENT=60012, NODE=50019
0., 0., -1.
** across the cut (axis along -z here, so m = 3): no transverse slip, no relative rotation
*EQUATION
2
50018, 1, 1., 50017, 1, -1.
2
50018, 2, 1., 50017, 2, -1.
2
50018, 4, 1., 50017, 4, -1.
2
50018, 5, 1., 50017, 5, -1.
2
50018, 6, 1., 50017, 6, -1.
*STEP
*STATIC
0.1, 1., 1.e-5, 0.25
*CLOAD
50019, 1, 1.60000000000e+04
*END STEP
*STEP
*STATIC
0.1, 1., 1.e-5, 0.25
*BOUNDARY, FIXED
50019, 1, 1
*CLOAD
… external loads
*END STEP
```

`*BOUNDARY, FIXED` freezes the pretension node at the end of step 1 (manual, *BOUNDARY: "The
FIXED parameter freezes the deformation from the previous step"), so step 2 is a tightened bolt,
not a constant force. The manual forbids a pretension surface adjacent to quadratic elements whose
faces belong to a contact surface; the beam route does not touch solid faces, so it does not
apply.

With contact between the plates (spec 05), the contact pairs, the preload step and the stepping
rules of spec 05 combine: step 1 closes the joint, step 2 loads it. Without contact, the study
still has two linear steps.

## 7. Results and verdict

- **Preload held**: at the end of step 1 each bolt's force equals its preload within 1% (pass);
  else fail, "Bolt-3 reached only 12 kN of its 16 kN preload": a solver modelling fault, never
  shown as a result.
- **Joint constant** C from the two steps, shown per bolt, with a textbook cross-check as a
  note, not a check: C = k_b / (k_b + k_m), with k_b from the shank and k_m from the frustum
  member stiffness (Budynas and Nisbett, _Shigley's Mechanical Engineering Design_, 10th ed.,
  ch. 8; Wileman, Choudhury and Green, "Computation of member stiffness in bolted connections",
  _J. Mech. Des._ 113 (1991) 432–437, doi:10.1115/1.2912801). The two agree loosely (the
  frustum is an estimate); a difference above 50% adds "the plates are stiffer or softer than
  a simple joint; the model's value governs".
- **Separation** (plates in contact): any contact pair around the bolt with zero contact force
  over the annulus's footprint after step 2 means the joint opened there. That is a fail outcome
  with the bolt and the place named. With bonded plates: `separated: null` and a note, "The
  plates are bonded, so they cannot separate in this model. A joint like this separates at an
  external tension of about P₀ = F_i / (1 − C) per bolt (here 21 kN)." (Shigley ch. 8).
- **Bolt safety factor** after loading, against proof strength, as in spec 08; plus a
  fatigue hint left to the fatigue spec (README interface I4).
- `contact` and `connectors` checks apply as in specs 05 and 07.

## 8. UI

- Bolt card: Preload field (placeholder "none"), with a text action "Use 75% of proof load (16.0
  kN)" under it that fills the field; the Shigley rule is the reason in its tooltip.
- Results: the Fit only toggle of spec 06 becomes "Preload only" when there is no fit
  (`results.render {step: "preload"}`); the Connectors table adds Preload and After load
  columns.
- Viewport: a separated region is drawn on both plates in the fail colour while its row is
  hovered.

## 9. Verification

| Case                       | Setup                                                                                                   | Reference                                                                                                                                                                                                                                                                                                                   | Tolerance                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `preloaded-bolt-holds`     | Two 10 mm plates, one M10 8.8 bolt with 20 kN preload, plates in frictionless contact, no external load | Bolt force = 20 kN; plate contact force = 20 kN (statics)                                                                                                                                                                                                                                                                   | 0.5%                          |
| `preloaded-bolt-loaded`    | Same with an external tension of 5 kN applied to the plates around the bolt                             | Bolt force rises by C × 5 kN with C from the model's own stiffnesses. Exactness check of the two-step logic (statics of the clamped plates, bolt tension and contact compression both positive): `F_bolt − F_contact = F_ext`; while the joint stays closed, `F_bolt = F_i + C F_ext` and `F_contact = F_i − (1 − C) F_ext` | 0.5% on the statics identity  |
| `preload-joint-constant`   | Same as above                                                                                           | Shigley's C from the frustum member stiffness, as a loose cross-check                                                                                                                                                                                                                                                       | 30% (stated as a cross-check) |
| `preloaded-bolt-separates` | Same with an external tension of 1.5 × F_i / (1 − C_model)                                              | The joint separates; outcome fail naming the bolt                                                                                                                                                                                                                                                                           | exact outcome                 |

The identity was checked against spike `pretension-beam` (10 kN preload, 5 kN separating load,
knots and cross-cut equations): bolt 11,369 N, joint compression 6,369 N, so
`F_bolt − F_contact` = 5,000 N = `F_ext`, and C = 1,369 / 5,000 = 0.274. An earlier draft of this
row read `F_bolt + F_contact − F_ext = F_i`, which those numbers break (12,738 against 10,000 N).
After separation the closed-joint relations no longer hold, and none of them is a multi-bolt
formula.

## 10. Tests and the guard

- Contracts: "75%" decodes to 0.75 × A_s × proof; above proof is refused.
- Solver: the shank is split into two B32 halves and a B31 pretension element;
  `*PRE-TENSION SECTION` names the B31; both cut nodes carry knot stubs; five equations cross
  the cut, none of them on the dof ccx's pretension equation takes; step 2 has
  `*BOUNDARY, FIXED` on every pretension node.
- **Guard (the bug class: a cut that silently passes no shear).** The cut is written by one
  function that returns the two knotted cut nodes together with their five equations, so a
  pretension element cannot be written without them; the spike stays in
  `benchmarks/test/spikes-assemblies.test.ts`.
- Server: preload held check; separation from contact forces; bonded-plates note.
- Evals: `evals/tasks/preloaded-bracket.json` (the agent reports preload, force after load and
  whether the joint separates).
- **Guard (the bug class: a preload that is lost in step 2).** The step builder's type for a
  study with preloaded bolts requires a `FreezePretension` entry in every step after the first,
  so a step list without it does not type-check; a deck test asserts it on every fixture.

## 11. Files touched and owned

Owns: the preload part of `connectors/bolt.ts` (after 08), the preload step in `steps.ts` (after
spec 06's fit step, same function), preload rows and separation in
`apps/server/src/pipeline/connectors.ts`, the joint-constant note in
`apps/server/src/pipeline/bolt-check.ts` (new), the Preload field, the benchmark cases, the eval.

## 12. Dependencies and effort

Depends on 05 (separation needs contact), 08, spike `pretension-beam` (ran: failed as first
specced, passed with knots and cross-cut equations, section 6). Parallel with 06 when the
step-list changes are merged in order. Effort **M**.

## 13. Open questions

- Should Loadpath accept a tightening torque and convert it with a nut factor (T = K F d,
  K ≈ 0.2 for plain steel per Shigley), stated as an estimate, or require a force?
- Default preload offered: 75% of proof load (Shigley's reusable-joint rule) or 90% (permanent
  joints)?
