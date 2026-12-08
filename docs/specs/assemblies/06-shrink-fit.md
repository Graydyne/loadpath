# 06 · Shrink and press fits

PARITY row: **CN-5**. PRD: H9. Wave 2, W2-contact.

**Status: revised after spike `clearance-negative` (failed).** `*CLEARANCE` does not give the
Lamé pressure on a curved C3D10 fit: the bore displacement is 16% low at 6 elements per quarter
and 3.3% low at 18, the pressure ranges from 1.8 to 782 MPa against 126, and ccx reports a third
of the contact area. Writing the interference into the slave face's node coordinates instead,
with no `*CLEARANCE`, gives the bore displacement within 0.85% (coarse) and 0.17% (fine) and the
pressure within 0.23% (`benchmarks/spikes/assemblies/clearance-negative/`). Sections 2, 5, 6, 10
and 11 below use that route.

## 1. Goal and user story

- **Maya** imports a gear on a shaft, modelled at the gear's real bore and the shaft's real
  diameter: they overlap by 0.015 mm. Loadpath proposed "the shaft is 0.015 mm larger than the
  gear's bore: a press fit". She confirms. The verdict reads "Holds: safety factor 1.9 … The fit
  presses the gear onto the shaft at 48 MPa and can carry 210 N·m before it slips." The fit
  pressure matches what a hand calculation gives her.
- **The agent**, asked "press-fit this bearing with 0.02 mm interference", sends
  `contact.set {kind: "shrinkFit", between: ["Bearing", "Housing"], interference: "0.02 mm"}` on
  a CAD where the two are the same size, and reports the fit pressure from `results_summary`.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                                | Loadpath                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The user models the overlap in CAD (or offsets a surface) and switches a contact set to "shrink fit"; the interference is whatever the facets of the mesh overlap by. | The interference is read from the B-rep radii (exact) or given as a number, and Loadpath writes it into the slave face's node coordinates (every node on radius bore + δ), so it is exact at every node whatever the mesh size. CalculiX's `*CLEARANCE` is not used: on a curved face it shifts each node against the flat master facet below it, and the fit pressure then depends on the facets (spike `clearance-negative`). |
| The fit pressure is something to probe for.                                                                                                                           | The fit pressure, the torque and axial force the fit can carry by friction (μ · p · area · r), and a Lamé check of the fit pressure are in the summary.                                                                                                                                                                                                                                                                         |

## 3. Contracts

`contact.set {kind: "shrinkFit", between, interference?, friction?}` (spec 00). Without
`interference` the pair must be a coaxial overlap (spec 02) and the interference is its radial
depth; with it, the pair must be coaxial (overlapping, coincident or with clearance: a stated
interference on a clearance pair is refused, "the shaft is 0.03 mm smaller than the bore; an
interference of 0.02 mm cannot be a fit here").

Summary, `interfaces[]` for shrink-fit pairs adds:

```ts
{
  kind: "shrinkFit"
  interference: number /* mm, radial */
  fitPressure: number /* MPa, mean over the fit */
  holdingTorque: number | null /* N·mm, μ p A r; null when frictionless */
  holdingForce: number | null /* N, μ p A */
}
```

## 4. Study model and file format

None beyond the contact item.

## 5. Mesher

- Overlapping pairs are left unfragmented (spec 01), so each body keeps its CAD radius: the
  slave face's nodes already lie on the shaft's radius, which is the interference.
- Nominal-size pairs (coincident cylinders after fragmenting) are unzipped (spec 04).
- **Interference in the nodes** (`apps/server/src/pipeline/fit-nodes.ts`, new). For a stated
  interference, or a CAD overlap that differs from it, every node of the slave (shaft) face moves
  radially from the fit axis to exactly bore radius + δ, and the mid-side nodes of element edges
  that run from that face into the body move by half the same amount. The move is a fraction of
  the element size (δ = 0.02 mm against 1 to 3 mm elements in the spike), so element quality does
  not change; the request builder refuses a move above 10% of the local element size with words
  ("the interference is too large for this mesh").
- The slave refinement of spec 05 applies; also at least 3 elements through the thinner wall
  (the hub), using the thin-wall rule.

## 6. Solver deck

A shrink fit is a spec 05 contact pair whose slave face already overlaps the master by δ (section
5); nothing else is written for it. Face-to-face contact ramps an initial overlap over the first
static step (`gencontelem_f2f.f`: in the first iteration of step 1 a negative clearance is stored
and released with the step time), so step 1 is the fit alone:

```text
*CONTACT PAIR, INTERACTION=SI2, TYPE=SURFACE TO SURFACE
C2S, C2M
*STEP
*STATIC
0.1, 1., 1.e-5, 0.25
** step 1: the fit alone; the overlap in the node coordinates is ramped in
*CONTACT PRINT, SLAVE=C2S, MASTER=C2M
CF
*CONTACT PRINT
CSTR
*END STEP
*STEP
*STATIC
0.1, 1., 1.e-5, 0.25
*CLOAD
…
*END STEP
```

Step 1 records the fit state; step 2 adds the loads. Results of both steps are read; the fit
pressure is the mean of step 1's CSTR pressures, not CF's normal force over its area: on the
spike's quarter bore CF printed 3,204 N, while the pressure (125.7 MPa) times the area (31.45 mm²)
is 3,953 N. CF's normal force is a resultant, not the integral of the pressure, on a curved face.

**Not used: `*CLEARANCE`.** The manual (§7.14) says it overwrites the actual clearance of every
slave point; ccx does that by moving each slave node along the normal of the flat master triangle
it projects onto (`adjustcontactnodes.f`). On a flat fit that is exact (spike: 103.26 MPa against
103.28); on a curved fit the triangles are chords and the spike's pressure ranged from 1.8 to
782 MPa against Lamé's 126. No study needs a flat interference today, so the deck never writes
`*CLEARANCE`.

A fit's two bodies are usually otherwise unheld radially (a hub on a shaft): the rigid-body
check counts the fit's normal directions as holding the hub radially, and spec 05's stabilising
springs hold what remains (rotation about the axis when frictionless), with the same 0.1% check.

## 7. Results and verdict

- `fitPressure` and the holding torque and force in the summary and verdict notes ("The fit
  presses the gear onto the shaft at 48 MPa and can carry 210 N·m before it slips.").
- **Lamé cross-check** (a quality note, not a check that can refuse): for a coaxial fit of two
  cylinders of the same length, the closed-form fit pressure is computed from the radii and the
  two materials (Budynas and Nisbett, _Shigley's Mechanical Engineering Design_, 10th ed.,
  §3–16, press and shrink fits); when the FE pressure differs by more than 15% the note says so
  and why that can be right (unequal lengths, a hub with holes).
- Slip: in step 2 a fit that slides (`sliding` true over the whole fit) is reported: "The load
  turns the gear on the shaft: the fit slips." That is a fail outcome when a target is set, with
  the fit's holding torque against the applied torque in the headline.
- Stress plots show step 2; a "Fit only" toggle under the stress legend shows step 1
  (`results.render {step: "fit"}`; the `step` key is new on render and probe and is accepted only
  when the study has a fit or preload).

## 8. UI

- Contact panel: Shrink fit card ("Pressed together by an interference"), the interference
  field filled with the measured overlap as its placeholder ("0.015 mm, from the CAD"), friction
  field.
- Viewport: selecting the fit shows the measured interference on the axis ("0.015 mm larger").
- Results: the Fit only toggle; the Connections table adds fit pressure and holding torque.

## 9. Verification

| Case                       | Setup                                                                                                                                                                                                                                | Reference                                                                                                                                                                                                                                                                                | Tolerance     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `shrink-fit-lame`          | Steel hub (bore 20 mm, outside 40 mm) on a steel hollow shaft (inside 10 mm), both 20 mm long, interference 0.01 mm radial, from CAD overlap, frictionless, quarter model with sliding symmetry planes and one axial sliding support | Same material: p = (E δ / (2b³)) · ((c² − b²)(b² − a²) / (c² − a²)) with a, b, c the inner, interface and outer radii and δ the radial interference; hub bore hoop stress σ_t = p (c² + b²)/(c² − b²) (Budynas and Nisbett, 10th ed., §3–16, eqs. 3-56 and 3-57; check against the book) | p 3%, σ_t 5%  |
| `shrink-fit-stated`        | Same, CAD at nominal size, `interference: "0.01 mm"`                                                                                                                                                                                 | Same                                                                                                                                                                                                                                                                                     | Same          |
| `shrink-fit-two-materials` | Aluminium hub on a steel shaft                                                                                                                                                                                                       | The general two-material form of the same equations                                                                                                                                                                                                                                      | p 3%          |
| `shrink-fit-torque`        | `shrink-fit-lame` with μ = 0.15 and a torque on the hub below and above μ p A b                                                                                                                                                      | Statics: holds below, slips (`ContactSlips` or the slip fail) above                                                                                                                                                                                                                      | exact outcome |

These extend PARITY's `shrink-fit-lame` row; the torque case depends on the loads spec's torque
load (LD-2) or uses a pair of opposite remote forces until it lands.

## 10. Tests and the guard

- Solver: a fit pair is an ordinary contact pair with two steps; no deck ever contains
  `*CLEARANCE` (a test greps every deck the solver tests write).
- Fit nodes: after the move every slave face node is at bore radius + δ within 1e-9 mm, and the
  mid-side nodes of the edges into the body at half the move; a move above 10% of the element size
  is refused.
- Study: a stated interference on a clearance pair is refused; a fit on non-coaxial faces is
  refused with words.
- Server: fit pressure from step 1; Fit only render; slip outcome.
- **Guard (the bug class: an interference that depends on the mesh).** A test meshes
  `shrink-fit-lame` at two sizes and asserts every slave face node of both decks lies at the same
  exact radius, bore + δ; the request builder's type for a shrink-fit pair requires
  `interference: number` (never null), and the node move is the only code that reads it, so a fit
  cannot be written relying on the facets' overlap. The spike stays in
  `benchmarks/test/spikes-assemblies.test.ts`, so a ccx whose `*CLEARANCE` starts to work shows up
  as a changed verdict.

## 11. Files touched and owned

Owns: `apps/server/src/pipeline/fit-nodes.ts` (the interference written into the node
coordinates), the fit step in `steps.ts`, fit fields in `summary.ts` and contracts `results.ts`, the
`step` key on render and probe (`commands/results.ts`), the Lamé note in
`apps/server/src/pipeline/fit-check.ts` (new), the Shrink fit card and Fit only toggle, the
benchmark cases and their formulas in `benchmarks/src/formulas.ts`.

## 12. Dependencies and effort

Depends on 05. Spike `clearance-negative` ran (failed for `*CLEARANCE`, passed for the node
move); the revision is in sections 2, 5, 6, 10 and 11. Parallel with 09 once 08 has landed.
Effort **M**.

## 13. Open questions

- Thermal shrink fits (heating the hub to assemble) are a temperature load on a thermal stress
  study, not this spec; should the shrink-fit card mention that the result is the assembled,
  cooled state?
