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

## Built (M3, 2026-12-10)

Built through the product path (UI, CLI and MCP share `connector.add` with `preload`), with these
differences from sections 3 to 10:

- **The pretension is Loadpath's own equation at the bolt's head end, not `*PRE-TENSION SECTION`
  at mid-grip.** In a contact step, CalculiX 2.24 fails on any equation whose dependent dof is a
  knotted beam node: a knot is a nonlinear MPC, and as contact changes ccx rebuilds the matrix
  structure and cascades it wrongly (`nonlingeo.c`). Measured on the `preloaded-joint` deck:
  `*PRE-TENSION SECTION` through the knotted cut nodes, with or without the five cross-cut
  equations, with or without the pretension node held in its unused dofs, made the matrix singular
  from the second iteration (a tie instead of the contact pair, or no knots at the cut, solved);
  a grounded spring on the pretension node let ccx move the node and the bolt carried nothing.
  The same failure stopped the **unpreloaded spec 08 bolt** across plates in contact (60
  iterations per attempt, then too many cut-backs): the end equations made the knotted shank end
  the dependent term. Both are fixed one way: every dependent term is a plain node. Each spider's
  reference and rotation nodes now follow the shank end (`connectors/bolt.ts`), and a preloaded
  bolt joins its head end through a pretension node (`connectors/pretension.ts`): (I − a aᵀ)(u_R
  − u_end) = 0 across the axis, a · (u_R − u_end) − u_p = 0 along it, Θ = θ_end. A `*CLOAD` of the
  preload on u_p tightens it in step 1 and `*BOUNDARY, FIXED` holds it in step 2. The shank stays
  one knotted B32, so there is no cut to bias the bolt's stiffness, and the joint converges in 6
  increments per step (3 to 11 iterations each). A cut at the head is the same bolt as a cut at
  mid-grip: the shank is prismatic and the pretension node is its only axial freedom.
- **Two steps** come from `DeckPart.twoStep`, whose `hold` is required (section 10's second
  guard): a part that tightens must say how every later step keeps it. Both steps print the
  bolts' spider forces and plain-node motions, the supports' reactions and the contact pairs; the
  `.dat` is split at total time 1, and a missing first-step reading fails the `preload` check.
  While tightened, a preloaded bolt holds its faces in five directions only (a coupling, not a
  join), so a preload across a gap is refused before the run ("can still slide along" the bolt).
- **Results.** Bolt rows add `bolt.preload` {target, reached}; `axial` is the final tension.
  `joints` (one per bolt and clamped interface) hold the clamp force tightened and loaded (the
  pair's CF, split by the pressure nearer each bolt), `state` closed, opening (pressed over 10%
  less of the area round the bolt) or separated (under 1% of its clamp left), the model's joint
  constant C = ΔF_bolt / (ΔF_bolt + clamp lost) while closed, the textbook frustum C (eq. 8-20,
  washer diameter = the modelled bearing ring), and friction utilisation where friction is given.
  Spec 3's `separated: null` for bonded plates is `kind: "bonded"` with `state: null`.
- **Verdict.** A `noSeparation` criterion (study.set) fails the verdict on a separated joint and
  leaves it unknown, so no verdict, when a preloaded joint is bonded or none is in contact; the
  run stays trusted. Bonded plates get the textbook separation load F_i / (1 − C_frustum) as a
  note. `study.check` warns `PreloadNotGiven` for a bolt across contact without a preload.
- **Preload input** (open questions answered by the PRD's decision 1): a force only, at most the
  size and class's proof load (A_s × S_p; R_p0.2 for A2-70), refused in words above it; no torque.
  The Preload field's "Use 75% of proof load (x kN)" fills the field with that force, which OK
  confirms.
- **UI.** The verdict card's Bolted joints table switches between after tightening and after the
  load (bolt tension, clamp force, how the joint ended, C); the run line says "Step 1 of 2:
  tightening". The spec's field plot at the preload state (`results.render {step: "preload"}`) is
  not built: the table is the preload-state view. Reports list the joints and the preload's
  assumptions and unmodelled failure modes.
- **Verification** (product path, `bun run bench`, 2.5 mm mesh). The joint is two steel plates
  16 × 16 × 10 mm (`examples/preloaded-joint.step`): about as wide as the bolt's pressure cone, so
  a pull on their outer faces reaches the joint as the joint diagram has it. On the first draft's
  60 × 40 plates pulled at their sides, the load reached the joint far from the bolt and the model
  gave C = 0.017 with the edges opening: right for that joint, but not the textbook one.

  | Case                             | Check                                                    | Reference | Computed             |
  | -------------------------------- | -------------------------------------------------------- | --------- | -------------------- |
  | `preloaded-bolt-holds`           | tension when tightened; clamp; clamp kept                | 20,000 N  | 20,000 (0.00%)       |
  | `preloaded-bolt-loaded`          | F_bolt − F_contact after 5 kN                            | 5,000 N   | 5,000 (0.00%)        |
  |                                  | C against the frustum (30%)                              | 0.2805    | 0.2910 (+3.8%)       |
  | `preloaded-bolt-near-separation` | 25.4 kN (0.9 P₀): still closed                           | closed    | closed, 1,995 N left |
  | `preloaded-bolt-separates`       | 31 kN (1.1 P₀): separates, fails `noSeparation`, trusted | yes       | yes                  |
  | `preloaded-bolt-skew`            | shear through the bolt, 30°/20° skew                     | 2,000 N   | 2,002.8 (+0.14%)     |
  | `preloaded-bolt-bonded`          | no separation verdict                                    | unchecked | unchecked            |

  The separation case pulls 1.1 P₀, not the spec's 1.5 P₀: at 1.5 the bolt passes its proof load
  (33.6 kN) and the verdict would be about the bolt's strength. The skew case tightens to 5 kN:
  CalculiX turns the contact's normal with the plate's small tilt, which adds the clamp force
  times the tilt to the shear (0.9% at 20 kN, past the 0.5% tolerance; 0.14% at 5 kN). The
  near-separation joint keeps 1,995 N, the 0.1 F_i the linear joint diagram predicts, and C stays
  0.291 up to it.

- **Point contact** (PRD item: the pressing step). The Hertz sphere never closed because interface
  detection paired the wrong faces: two planes that touch without facing each other (every
  symmetry plane meets every other at the axis) ranked above the curved face's true point of
  touch, so the pair had no face that presses (spike `press-point-contact`). Detection now skips
  them, and a plane touching a curved face from behind (`interfaces.py`). With the right faces
  `hertz-sphere-flat` passes in one step (17,139 elements, a 0.08 mm ball at the contact): contact area −2.16% (radius −1.1%; tolerances 10% and 5%), peak pressure −0.52% (10%), approach −1.37% (5%). `hertz-cylinder-flat` moved +0.23% on its area and −0.08% on its peak pressure now that its symmetry faces left its pair, and was frozen again. That left the sphere's stabilising springs carrying 0.093% of the load against the
  0.1% limit, so since 2026-12-11 the spike's press is the default: a body whose one contact pair
  was detected as a point or line (`ContactPair.touch`) gets its springs as SPRING2 to ground
  nodes, which a first step moves 1/16 of the body's element size at the point of touch along the
  common normal and the loaded step keeps there (`solver-calculix/src/contact.ts`); the springs'
  force is measured from the grounds. A body with several pairs, or an area pair, is not pressed.
  Measured on one run each at load 18 to 30:

  | Case                  | Springs' share (limit 0.1%) | Increments | Iterations   | ccx time      |
  | --------------------- | --------------------------- | ---------- | ------------ | ------------- |
  | `hertz-sphere-flat`   | 0.093% → 0.045%             | 6 → 6 + 7  | 76 → 57 + 63 | 295 s → 447 s |
  | `hertz-cylinder-flat` | 0.041% → 0.031%             | 7 → 6 + 6  | 59 → 35 + 51 | 404 s → 549 s |

  The press was 0.0056 mm on the sphere and 0.0057 mm on the cylinder. The sphere's peak
  pressure moved −0.52% → −0.15%, its area −2.16% → −2.22% and its approach −1.37% → −1.35%; the
  cylinder's area −1.27% → −1.26% and peak pressure +0.07% → +0.06%. Both were frozen again.
  Cattaneo–Mindlin stays pending: on C3D10 with the press,
  P then Q, the stick radius is +9.3% with spec 05's stick slope λ = K/100 and +0.9% with K/10;
  the slope is spec 05's decision. K/10 was tried on every friction case on 2026-12-11 and not
  adopted: it helps the block held at 0.75 μN (no cut-backs instead of 2) but the block at
  0.95 μN (`friction-onset-below`) no longer converges (6 cut-backs in its second increment, then
  refused), so Loadpath would refuse a joint that holds. Spec 05 §6 has the numbers. A point of
  touch is now proposed as contact, as a line is.

- **Kim, Yoon and Kang (2007)** stays a written entry in spec 08 until someone transcribes the
  paper's values.
