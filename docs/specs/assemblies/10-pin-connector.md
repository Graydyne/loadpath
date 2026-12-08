# 10 · Pin connectors

PARITY row: **CN-9**. PRD: M9 ext. Wave 2, W2-connect.

## 1. Goal and user story

- **Maya** checks a clevis: a lug between two fork plates, a 12 mm pin through all three holes,
  no pin in the CAD. She adds a Pin through the three holes. The lug turns freely on it; the
  verdict says "Holds … The pin carries 8.0 kN in double shear, safety factor 4.1."
- **The agent** sends `connector.add {kind: "pin", holes: "hole2"}` (the coaxial stack of hole 2)
  and reports the pin force and the lug stress, noting that stress at the hole edge comes from
  a simplified pin (section 7).

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                                                     | Loadpath                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A pin connector joins cylindrical faces with options for rotation and translation; the hole is held rigidly round, and the bearing stress it shows is rarely labelled as an approximation. | The pin joins each bore radially to one rigid pin axis, rotation about the axis free by default, axial movement locked by default. Two routes, chosen by what the person needs: the **connector** (fast, linear, forces exact, hole-edge stress approximate) and **contact** with a pin body (spec 05, exact bearing stress, slower). Loadpath says which one ran and what it cannot show. |

**What a linear pin cannot do.** A real pin bears on one side of each hole only, with a pressure
that is roughly cosine over about half the circumference (Johnson, _Contact Mechanics_, 1985,
conforming cylinders, doi:10.1017/CBO9781139171731). A linear connector ties the whole bore
radially, so it pulls on the far side as well as pushing on the near side, and it holds the hole
round. Net forces, reactions, the pin's shear and the stress away from the hole (beyond about
one hole diameter, Saint-Venant) are right; the peak bearing and hoop stress at the hole edge
are not. Loadpath therefore excludes the bore's own peak from the verdict with that reason and
offers contact as the fix when the hole edge governs.

## 3. Contracts

`ConnectorPinSchema` (spec 00): `holes`, optional `diameter`, `rotation` (`"free"` default,
`"locked"`), `axial` (`"locked"` default, `"free"`). `holes` must resolve to coaxial
cylindrical faces in at least two bodies; `HolesNotCoaxial` otherwise.

Summary rows: `force`, `shear` (the largest shear across any plane between two bodies on the
pin), `safetyFactor` (pin shear stress against 0.577 × the pin material's yield, von Mises in
pure shear), and `pin: { diameter; shearPlanes: number; material }`. The pin's material is the
study default unless the person sets one with `item.update`.

## 4. Study model and file format

Connector item.

## 5. Mesher

Nothing new: the bores are faces. A bore shorter than two elements along its length gets a
derived refinement (like spec 05's) so the spider has more than one ring of nodes.

## 6. Solver deck

`packages/solver-calculix/src/connectors/pin.ts` replaces spec 07's stub. One reference node R
and one rotation node Θ for the whole pin, on the pin axis at the middle of the stack; Θ is
written in pin-local axes with `*TRANSFORM, NSET=` so its local direction 3 is the pin axis. Each
bore's nodes get spec 07 spider equations in the bore's cylindrical system with the components
chosen by the options:

| Option                      | Equations per bore node                     |
| --------------------------- | ------------------------------------------- |
| always                      | radial: (u_i − u_R − θ × r_i) · e_r = 0     |
| `axial: "locked"` (default) | axial: (u_i − u_R − θ × r_i) · e_z = 0      |
| `rotation: "locked"`        | tangential: (u_i − u_R − θ × r_i) · e_t = 0 |

With rotation free, θ about the pin axis appears in no equation (θ_z × r is tangential), so that
local dof of Θ is left out of the equations and stays inactive; ccx drops dofs that belong to no
element or equation. Each bore after the first is a separate body, so the pin joins bodies only
through R and Θ, and the pin's own flexibility is not modelled (a rigid pin; the open question
asks whether to add a beam as for bolts).

This route is chosen over CalculiX's `*COUPLING` + `*KINEMATIC` with a cylindrical
`ORIENTATION` (which can constrain radial and axial only) because the kinematic coupling is a
nonlinear MPC with its own rotation node, and its reference-node reaction "does not work"
(manual §7.80); the linear spider keeps one mechanism for every connector.

## 7. Results and verdict

- Pin shear per plane from the bores' radial spider forces (the nodal internal forces of each
  body's elements on its bore, summed per body): in a clevis, two planes of F/2.
- Pin safety factor τ = V/(πd²/4) against 0.577 × yield; the verdict can name the pin as
  governing.
- **Hole-edge stress** on each bore and one hole radius around it is classified "near a pin,
  modelled simply" by the singularity classifier: excluded from the trusted peak with the
  reason, and the verdict note offers the exact route when it would have governed: "The highest
  stress is at the lug's hole, where the pin is modelled simply. For the bearing stress there,
  model the pin as a part in contact." The fix is concrete when the CAD has no pin body: it is a
  sentence, not a command, since creating a pin body is CAD work.
- Free rotation with nothing else holding a body's spin about the pin is caught by the rigid-body
  check before ccx (a clevis lug with only the pin is a mechanism); the fix proposes locking
  rotation or a support.

## 8. UI

- Pin card: Holes (selection box, a click picks the coaxial stack), Rotation (Free, Locked
  segmented control), Along the pin (Locked, Free), Diameter field with the smallest hole as its
  placeholder.
- Viewport: a pin glyph, a line along the axis through the stack with a short perpendicular tick
  at each body.
- Verdict details: the Connectors table adds pin rows (shear per plane, safety factor).

## 9. Verification

| Case               | Setup                                                                                             | Reference                                                                                           | Tolerance             |
| ------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------- |
| `clevis-pin`       | A lug between two fork plates, 12 mm pin, fork fixed at its base, 16 kN pull on the lug's far end | Statics: double shear, V = 8 kN per plane; τ = 8,000/113.1 = 70.7 MPa                               | 0.5% force, 1% stress |
| `clevis-far-field` | Same; stress in the lug's shank 2 diameters from the hole                                         | σ = F / A_shank (axial bar)                                                                         | 3%                    |
| `pinned-link-free` | A link pinned at one end to a fixed bracket and supported on rollers at the other, loaded across  | Statics of a simply supported link: reactions F·a/L and F·b/L; no moment at the pin (rotation free) | 1%                    |
| `pin-locked`       | Same with rotation locked and the far support removed                                             | Cantilever: the pin end carries the moment F·L                                                      | 1%                    |

## 10. Tests and the guard

- Solver: equations per option in the bore's cylindrical system; Θ transformed to pin axes; free
  rotation leaves Θ's local 3 out of every equation.
- Study: non-coaxial holes refused; one body only refused ("A pin joins at least two parts").
- Server: double shear on `clevis-pin`; hole-edge exclusion reason; the mechanism caught before
  ccx.
- **Guard (the bug class: an approximation reported as a result).** Every connector writer
  returns, with its equations, the list of faces where its stress is approximate
  (`approximateNear: FaceId[]`), and the summary builder takes it as a required input to the
  singularity classifier. A table test asserts every `ConnectorKind` declares it (spring and
  rigid: the spider faces; bolt: the annuli; pin: the bores).

## 11. Files touched and owned

Owns: `packages/solver-calculix/src/connectors/pin.ts`, pin rows in
`apps/server/src/pipeline/connectors.ts`, the near-pin class in `singularity.ts` (one rule), the
Pin card and glyph, the benchmark cases.

## 12. Dependencies and effort

Depends on 07. Parallel with 05 and 08. Effort **M**.

## 13. Open questions

- Should the pin have its own flexibility (a beam per segment between bores, as for bolts: B32
  with knot stubs at its ends, since ccx refuses a round B31 and drops rotation equations at a
  beam end without a knot, spike `beam-rotation-equation`)
  or stay rigid? Rigid overstates stiffness for long pins with wide gaps.
- Should the pin proposal also offer "Add a pin part in contact", generating a cylinder body
  from the bore? That is geometry creation, which Loadpath does not do today.
