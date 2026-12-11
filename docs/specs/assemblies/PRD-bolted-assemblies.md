# Loadpath PRD — Contact and preloaded bolted assemblies

**Status:** Proposed · **Priority:** P0 adoption milestone · **Date:** December 9, 2026 (US Central)  
**Product:** Loadpath · **Existing requirements:** H9, CN-4, CN-7, CN-8  
**Suggested repository location:** `docs/specs/assemblies/PRD-bolted-assemblies.md`

## 1. Summary

Make Loadpath useful for engineers who design assembled hardware, not just individual linear-elastic parts. A user or an external AI agent should be able to import a STEP assembly, define how its parts touch, specify bolt connectors and their preload, apply service loads, and determine whether the assembly remains clamped, separates, or slips within the validated model's limits.

Keep CalculiX as the solver and Gmsh as the mesher. The immediate work is to expose and verify the capabilities that the current application does not provide. Do not introduce NGSolve as a dependency merely to close these gaps.

The new workflow must work through the desktop UI, CLI and MCP using the same typed commands, and preserve Loadpath's existing inspectable setup, local execution, reproducible reports and numerical trust checks.

## 2. Customer evidence and opportunity

A principal mechanical engineer at a robotics company reviewed Loadpath 0.1.8 and shared a Claude-generated comparison against the team's existing NGSolve + Netgen and PyNiteFEA workflows, and said they would stick with NGSolve.

| Feedback from the comparison                                                                                                             | Product implication                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loadpath: linear statics, modes, buckling; NGSolve: programmable physics                                                                 | Extend the validated structural assembly workflow before attempting arbitrary physics.                                                                         |
| Contact, bolts and nonlinear: none in Loadpath; contact and preload available in their NGSolve workflow, with the table noting “no slip” | Prioritize unilateral contact, bolt connectors and force-based pretension. Validate friction and slip explicitly.                                              |
| Loadpath setup in minutes vs. a script per part taking hours                                                                             | Preserve low-friction setup, including automatic interface and coaxial-hole proposals. Treat the reported times as qualitative feedback, not measured savings. |
| MCP/JSON CLI, STEP import, export and reports rated favorably                                                                            | Keep these as first-class capabilities for assemblies.                                                                                                         |
| Mac-only packaging, while existing tools run on a P620 workstation                                                                       | Ship and test x86-64 Windows and Linux builds; confirm the user's OS before treating their particular workstation as covered.                                  |
| Roughly 150k elements vs. millions of unknowns in the existing stack                                                                     | Publish realistic model-size, memory and solve-time measurements; do not compare elements to degrees of freedom as equivalent.                                 |
| Six-day-old project, one author vs. established libraries                                                                                | Make verification reproducible and limitations explicit. Invite outside engineers to reproduce reference cases.                                                |

**Evidence limits:** This is one prospective user's review, not a validated market study or commitment to adopt. Its 1–4% agreement claim is not independent numerical validation unless the underlying runs and inputs can be reproduced. We do not know which individual blocker is decisive for this engineer. The “no slip” entry describes the comparison, not a universal limitation of NGSolve.

## 3. Goals and non-goals

### Goals

- **G1 — Physical fidelity:** represent compression-only contact, opening and Coulomb friction on supported solid assemblies. Never silently substitute bonded interfaces for requested physical contact.
- **G2 — Real bolted joints:** model simplified bolt stiffness, specified clamp preload and subsequent service loads with retained tightening displacement. Report bolt tension, clamp force, separation and applicable strength checks.
- **G3 — Agent parity:** users and agents can create, inspect, edit, undo, suppress, save and rerun the same assembly study. Ambiguous physical assumptions are surfaced before solving.
- **G4 — Trust:** convergence, global and per-body balance, contact penetration, stabilization and mesh sensitivity gate the result. A failed or incomplete run cannot yield a trusted safety factor.
- **G5 — Adoption:** an engineer can install Loadpath on a supported x86-64 workstation and reproduce a documented assembly case offline.

### Non-goals for this milestone

General material plasticity, large-deformation structural mechanics, arbitrary weak-form/PDE authoring, explicit dynamics, fatigue, thermal contact, full thread-resolved bolts, detailed bolt-hole bearing after gross slip, gasket nonlinearities, arbitrary multiphysics, and certified design approval. Shrink fits, pins, imperial fasteners and prestressed modal/buckling are separate increments unless already delivered by their owning specs.

Contact is nonlinear even with small-displacement, linear-elastic materials. Update the existing PRD's nonlinear non-goal to distinguish **contact nonlinearity** (in scope) from general geometric/material nonlinearity (out of scope).

**Changed 2026-12-10 (founder's approval):** general material plasticity and large deformation left this milestone's non-goals and are in scope as nonlinear static analysis (main PRD row H10, `docs/PARITY.md` ST-12): isotropic hardening on a cited true stress-strain curve, `NLGEOM` as a study option, a verdict on plastic strain, and the contact and preload increment loop reused, so a plastic or large-deformation study still combines with contact and bolts. Nonlinear dynamics, hyperelastic and creep materials, damage and fracture stay out.

## 4. Target users and jobs

**Primary:** A practicing mechanical engineer, principal engineer or simulation lead designing fixtures, mounts, flanges, structural housings and other assembled hardware. They need a quick first-pass assessment and enough evidence to decide whether to refine the design or escalate to their established FEA workflow.

**Co-primary:** An agent operating the same study. It should ask for missing loads, preload, friction and criteria rather than assume values that determine whether the joint passes.

### Reference user story

An engineer imports a bracket and base plate assembly with four aligned mounting holes. Loadpath proposes the mating faces and bolt stacks. The engineer or agent confirms frictional contact, assigns materials, selects the correct bolt size and grade, supplies a preload force and external loads, and sets the applicable displacement/strength and joint criteria. Loadpath runs a tightening step followed by service loading and reports:

- Whether the bolt preload was achieved and retained in the intended loading sequence.
- How the bolt force and clamping force changed after loading.
- Where the interface remains closed, opens, or is at risk of sliding.
- What stress/deflection and bolt strength checks are valid, and what the simplified model cannot establish.
- Whether the result is trusted, has caveats, or must be withheld, with the actual reasons.

The engineer can change the load or preload and rerun without recreating the setup. All actions and assumptions are inspectable in the study history.

## 5. Functional requirements

| ID  | Priority | Requirement                                                            | Acceptance                                                                                                                                                                                                                                                 |
| --- | -------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Must     | Multi-body STEP import, material per body, separate interface topology | Body identity survives normal reimports; nonphysical overlap is flagged; contacting bodies are not accidentally fused.                                                                                                                                     |
| A2  | Must     | Explicit bonded, free and no-penetration interface choices             | Both contact sides can be selected/confirmed; bonded and free behavior remain distinct; all applicable assumptions are reported.                                                                                                                           |
| A3  | Must     | Frictionless and Coulomb-friction contact                              | Contact transmits compression, permits opening, and models tangential transfer only as appropriate. Zero/omitted friction is identified as frictionless; no arbitrary friction coefficient is inferred.                                                    |
| A4  | Must     | Simplified metric bolt connector from coaxial holes                    | Size, grade, grip and connection faces are inspectable; bolt arrays produce one result per bolt; invalid hole stacks and unsupported configurations are rejected.                                                                                          |
| A5  | Must     | Force-based bolt preload                                               | Positive preload in force units, bounded by the verified grade/size proof load; explicit user confirmation for any offered percentage preset. No torque conversion or guessed preload.                                                                     |
| A6  | Must     | Two-step tightening and service loading                                | Tightening force reaches its specified value, the attained pretension displacement is locked, and service loads are applied in the second step; no constant-force substitution.                                                                            |
| A7  | Must     | Contact and bolt results                                               | Per-interface normal/shear forces, contact area, pressure and opening/sliding indicators within model limits; per-bolt preload, final force, applicable shear/bending and strength metrics. Distinguish measured movement from a friction-limit indicator. |
| A8  | Must     | Joint-level criteria and verdict                                       | Explain loss of contact/clamp force, excessive slip and bolt/part strength failures separately from numerical failure. A stable, converged separated joint can be a valid result that fails an explicit no-separation criterion.                           |
| A9  | Must     | UI, CLI, MCP and reports                                               | Same commands, setup validation, run results and trust decisions across all clients. Reports identify model assumptions and unsupported failure modes.                                                                                                     |
| A10 | Must     | Offline workstation builds                                             | Clean Windows x64 and Linux x64 installation and packaged solve tests, including a frictional joint and preloaded assembly. Preserve macOS behavior.                                                                                                       |
| A11 | Should   | CAD revision and repeat studies                                        | Keep selections when geometry matches confidently; require confirmation when a bolt or contact face no longer maps safely. Invalidate all affected cached results.                                                                                         |
| A12 | Should   | Model-size and performance characterization                            | Publish repeatable size/runtime/memory curves, solver configuration and known limits for linear and contact assembly cases.                                                                                                                                |

## 6. Experience and command contract

### Desktop

Use the existing Connections and Connectors study-tree sections. On import, surface proposed interfaces and aligned bolt stacks, with highlighted faces and an explanation of each proposal. Keep the inspector compact: contact kind, two sides, friction; bolt stack, size, grade, preload. Expose derived numerical settings in result details, not as unexplained controls on the default panel.

Show actual solver increments and load-stage progress, support cancellation, and provide a preload-state versus final-state view. Result details contain contact pressure, supported contact status fields, and per-bolt force rows. Preserve existing visible agent activity and undo/redo.

### Agent / CLI

Reuse the command families already declared in `packages/contracts/src/commands/` rather than add a second agent-only interface. The following are target commands based on the existing schemas, not claims that these kinds work in the current release. Selectors refer to a hypothetical example assembly.

```json
{
  "cmd": "contact.set",
  "kind": "contact",
  "between": ["body1", "body2"],
  "friction": 0.2,
  "name": "Bracket to base"
}
```

```json
{
  "cmd": "connector.add",
  "kind": "bolt",
  "through": "holes.mount",
  "size": "M8",
  "grade": "8.8",
  "preload": "10 kN",
  "name": "Mounting bolts"
}
```

These numbers illustrate syntax only. They are not recommended values for a real joint. Reuse `study_apply`, `study_check`, `study_run`, `results_summary`, `results_probe`, rendering and reporting tools. Maintain the existing MCP description budget. Extend `study.check` and its expected-setup comparison to account for requested contact/bolt semantics. Do not mark a kind `available: true` until its end-to-end gates pass.

**Agent behavior:** Never infer a friction coefficient, grade, proof-load fraction or tightening force from a vague request. Explain the assumption if a frictionless screening case is explicitly authorized. Do not convert contact to a tie, or replace preload with arbitrary pressure to obtain a successful run. For incompatible study types, refuse the requested physical behavior or offer an explicitly accepted approximation; never imply a bonded modal study predicts the response of a preloaded contact assembly.

## 7. Implementation strategy

Detailed numerical implementation already exists in the repository's assembly specs. This PRD sets priority and completion criteria; it does not replace those contracts or the results of the December 7 deck spikes.

| Existing spec / component                         | Work required                                                                                                                                                                                            |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assemblies 00–04                                  | Verify prerequisite contracts, body/material mapping, interface detection, ties and independent contact meshes. Reuse shipped work; finish incomplete prerequisites.                                     |
| Assemblies 05 — Contact                           | Implement and validate face-to-face penalty contact for C3D10, separate interaction per pair, derived stiffness, friction, increment controls and per-pair contact results. Reuse the documented spikes. |
| Assemblies 07–08 — Connector foundation and bolts | Implement the shared spider/node allocation and validated B32 connector approach. Keep knot and dependent-DOF safeguards. Document simplified head/nut coupling and omitted shank-hole contact.          |
| Assemblies 09 — Bolt pretension                   | Reuse the validated split-shank pretension approach, including cut-node knots and equations needed to transfer shear and rotation. Freeze pretension displacement before service loading.                |
| Packaging                                         | Complete Windows and Linux runtime verification from existing scripts. Do not advertise PaStiX on a build that lacks it; preserve distribution licensing and native-tool isolation.                      |
| Performance                                       | Profile meshing, factorization, nonlinear increments, output parsing, peak memory and solver-specific fallback behavior on actual shipped builds.                                                        |

Maintain the existing typed/Effect boundaries, branded units, separate native processes, command/history layer and server pipeline. Prefer explicit result types for converged contact and preload states. Parse contact output (`CF`, `CSTR`, `CDIS` and related diagnostics) from the actual supported solver build; handle absent, incomplete or inconsistent data as errors rather than zeros.

### Technical decisions to resolve before implementation

1. **Preload schema mismatch:** current `ConnectorBoltSchema` accepts a force, while spec 09 also proposes percentages of proof load. For this milestone, keep the external command force-based; a UI preset may calculate an explicit force after confirmation. If percentage syntax is added later, update the schema and docs together.
2. **Joint balance correction:** spec 09's `preloaded-bolt-loaded` row currently states `F_bolt + F_contact − F_ext = F_i`. For a simple axially loaded joint using positive magnitudes for bolt tension and compressive contact force, the correct equilibrium after loading is `F_bolt − F_contact = F_ext`. Verify sign conventions against the deck output and correct the benchmark before relying on it. In the ideal closed linear joint, `F_bolt = F_i + C F_ext` and `F_contact = F_i − (1−C) F_ext`, where C is the bolt's share of applied tensile load. This relationship changes after separation; it is not a general multi-bolt formula.
3. **Connection defaults:** retain legacy bonded workflows where already supported, but require explicit interface choices for this reference joint. An overlapping interference fit must not be silently merged. Frictionless may be the offered default, labeled clearly; an agent must not present it as a known property of the real surfaces.
4. **Compatibility policy:** the existing assemblies plan proposes bonded approximations for certain other analysis types. In this milestone, require an explicit opt-in to such an approximation, or block it with an actionable explanation.
5. **Bolt limits:** grade proof strength is not a complete joint design standard. Do not claim validated combined loading, thread failure, fatigue or clearance-bolt bearing unless independently verified. A simplified connector's shear/bending outputs must carry their limitations.
6. **Performance and packaging:** benchmark the existing native solver builds first. Larger models, parallel solver changes and a second backend require separate evidence and prioritization; this PRD does not promise million-DOF parity.

## 8. Numerical verification and trust gates

Reuse the numeric gates specified in assemblies 05 and 09 as minimum release requirements. The table below expresses the intended product behavior. Confirm implementation against actual `ccx` output and reference cases before declaring support.

| Gate                              | Expected behavior                                                                                                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nonlinear convergence             | Complete every requested load stage. An incomplete step is not a successful final answer. Report convergence failures and useful diagnostics.                                                                         |
| Global and body-level equilibrium | Preserve existing pass threshold of 0.1% for normalized force/moment balance; warn up to 1%, refuse above 1%. Include connector and contact forces in body balances without double-counting internal forces globally. |
| Contact penetration               | Per existing spec 05: pass at ≤0.1% of local element size, caveat up to 1%; refuse if >1% remains after the defined stiffened re-solve. Derive settings, record retries and report actual overlap.                    |
| Stabilization                     | Any artificial holding force must be measured; refuse if it materially supports the load (spec 05 gate: >0.1%). Never report a physically unrestrained body as stable because numerical springs hold it.              |
| Preload attainment                | Each bolt reaches the target within 1% at the completed tightening step. Verify the locked displacement is present in every subsequent step.                                                                          |
| Contact-state / mesh sensitivity  | Compare contact force, area, opening/sliding state, bolt force and relevant stresses across refinements. Investigate state changes instead of interpreting one stress peak as convergence.                            |
| Missing/invalid result data       | Fail closed on missing output, ignored cards, invalid numbers, unresolved contact state or unverified substitutions. Old successful results are marked stale after relevant edits.                                    |

Use the repo's existing separation between **physical outcome** (e.g., joint opens or exceeds strength criteria) and **numerical quality** (e.g., converged and trustworthy within modeled assumptions). A physically failed design is not necessarily a failed solver run. Do not issue an unconditional “holds” claim when separation, slipping or other requested criteria cannot be assessed.

## 9. Release acceptance tests

All applicable existing benchmarks remain green. New mandatory cases must pass via the real product path, not only raw solver decks. Reuse the exact reference definitions and tolerances in specs 05, 08 and 09 when they are stricter. Check that packaged builds and source builds produce consistent outcomes.

| Case                                    | Required observation / reference                                                                                                                                                                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frictionless compressed blocks          | Applied normal load transferred through interface; no fictitious tensile traction; body balance passes.                                                                                                                                                   |
| Interface opens under tension           | No tensile contact force; supported bodies remain numerically stable; opening is reported.                                                                                                                                                                |
| Hertz sphere/flat contact               | Contact radius and approach within 5%, peak pressure within 10% of the analytical reference, as in spec 05.                                                                                                                                               |
| Friction below and above threshold      | For the spec's clamped block, below-threshold shear transfers without gross sliding; above-threshold unrestrained case yields the correct failure, not fictitious support. Add a restrained-slip case if the release claims sliding displacement support. |
| Bolt without preload                    | Axial stiffness and force, transverse/bending behavior and multi-bolt load distribution pass existing spec 08 cases.                                                                                                                                      |
| Preload only                            | Bolt tension and interface compression match the requested clamp force within the reference tolerance (0.5% for the spec 09 reference case).                                                                                                              |
| Preload plus tensile service load       | Final bolt/contact forces satisfy the corrected statics identity within the reference tolerance; bolt load increases and clamping force decreases before separation.                                                                                      |
| Separation                              | Increasing service tension opens the interface at the expected condition; report loss of clamp and fail an explicit no-separation criterion.                                                                                                              |
| Skew bolt / pretension cut              | Shear and rotation transfer across the cut for non-axis-aligned bolts; no silently dropped equation terms.                                                                                                                                                |
| Bonded-vs-contact mismatch              | Bonded interfaces never receive a “no separation” verdict as if they were physical contact; any approximation must be explicit.                                                                                                                           |
| Invalid setup and solver nonconvergence | Missing friction/preload assumptions, unsupported contact configurations, unstable bodies, dropped deck cards and incomplete steps produce actionable errors or caveats as appropriate.                                                                   |
| Cross-platform                          | Offline run from clean macOS arm64, Windows x64 and Linux x64 environments; compare final results against reference tolerances, not byte-identical logs. Check CLI/MCP, reports, path encoding, cancellation and native process cleanup.                  |

### Agent evaluation

Add tasks covering contact setup, frictionless versus frictional cases, bolt pattern and preload, ambiguity resolution, an opening joint, solver failure, and inspecting the final result. Grade from the recorded commands and solver outputs rather than prose alone. Require all safety-critical refusal tests to pass on the supported reference agents; publish actual end-to-end completion rates separately.

## 10. Delivery sequence

| Milestone                     | Exit condition                                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0 — Audit and unblock        | Confirm current `main`, which prerequisite assembly specs have landed, and exact packaged solver versions. Reproduce existing deck spikes and resolve the benchmark sign error.                                    |
| M1 — Contact                  | Deliver no-penetration/frictional contact through UI and MCP; pass contact checks and verification.                                                                                                                |
| M2 — Bolts                    | Deliver connector foundation and verified bolt stiffness/force reporting; may proceed in parallel with M1 after shared prerequisites.                                                                              |
| M3 — Preloaded assembly       | Combine M1 and M2 with the two-stage pretension workflow; pass joint separation and cut-transfer guards.                                                                                                           |
| Parallel platform track       | Validate and release Windows x64 and Linux x64 using the existing packaging plan. Re-run M1–M3 packaged cases as they land.                                                                                        |
| M4 — Public reference release | Publish example STEP assembly, reproducible study commands, benchmark report, support matrix, limitations, and measured setup/solve timings. No experimental feature advertised as supported until its gates pass. |

Keep existing dependency order and file ownership in `docs/specs/assemblies/README.md`; do not make unrelated broad refactors. General nonlinear mechanics and multi-solver architecture are follow-on discovery, not release prerequisites.

## 11. Success measures and follow-up

Proposed release metrics (targets, not achieved results):

- 100% of mandatory new reference and safety-critical cases pass; no regression in existing verified cases.
- At least four of five practicing engineers can configure and run the reference assembly in ten minutes without help, excluding long solve time (report setup and solve times separately).
- Every tested user-facing command is available via the same validated agent command layer; record completion and failure rates on the reference tasks.
- Three packaged platform configurations reproduce the reference assembly within tolerance, with tool versions and solver choices documented.
- Publish a performance baseline that includes element count, nodes, mechanical DOFs, RAM, cores, solver/build, wall time and contact increments. Use the existing 200k-element linear target as a separate benchmark, not a promise for nonlinear contact. Increase limits only when validated.

After M4, invite the engineer to review the new reproducible assembly case if appropriate. Share a concise update only when the relevant blockers have actually been resolved. Ask which gap remains most important, rather than imply that their feedback constituted a commitment to switch.

## 12. Source notes and engineering references

- Customer feedback: user-provided customer conversation and comparison table, Loadpath 0.1.8, December 9, 2026. Treat as qualitative customer research; obtain permission before public attribution or publication of the screenshot.
- [Loadpath README](https://github.com/Graydyne/loadpath/blob/main/README.md); [existing PRD](https://github.com/Graydyne/loadpath/blob/main/docs/PRD.md); [architecture](https://github.com/Graydyne/loadpath/blob/main/docs/ARCHITECTURE.md); [parity matrix](https://github.com/Graydyne/loadpath/blob/main/docs/PARITY.md); [result methodology](https://github.com/Graydyne/loadpath/blob/main/docs/RESULTS-METHOD.md).
- [Assembly spec index and dependency graph](https://github.com/Graydyne/loadpath/blob/main/docs/specs/assemblies/README.md); [foundation and deck spikes](https://github.com/Graydyne/loadpath/blob/main/docs/specs/assemblies/00-foundation.md); [05 Contact](https://github.com/Graydyne/loadpath/blob/main/docs/specs/assemblies/05-contact.md); [08 Bolt connector](https://github.com/Graydyne/loadpath/blob/main/docs/specs/assemblies/08-bolt-connector.md); [09 Bolt pretension](https://github.com/Graydyne/loadpath/blob/main/docs/specs/assemblies/09-bolt-pretension.md).
- [Contact command schema](https://github.com/Graydyne/loadpath/blob/main/packages/contracts/src/commands/contacts/contact.ts) and [bolt command schema](https://github.com/Graydyne/loadpath/blob/main/packages/contracts/src/commands/connectors/bolt.ts) currently declare their respective kinds unavailable. [Windows test plan](https://github.com/Graydyne/loadpath/blob/main/packaging/WINDOWS-TEST.md) describes a scripted build awaiting runtime testing.
- CalculiX keyword documentation (older HTML mirror; verify behavior against the project's 2.24 executable and existing spikes): [pretension section](https://feacluster.com/CalculiX/ccx_2.18/doc/ccx/node315.html), [contact results](https://www.feacluster.com/CalculiX/ccx_2.18/doc/ccx/node234.html), [contact forces](https://feacluster.com/CalculiX/ccx_2.18/doc/ccx/node237.html). The repository's detailed specs cite its version-specific manual and source.

**Document limitations:** This is a proposed product plan based on the reviewed repository files and customer feedback. No source code was changed, solver tests executed, installer validated or implementation effort estimated in creating this document. The existing engineering specifications remain authoritative on validated deck details, subject to the corrections and product decisions noted above.

## 13. M0 audit (December 10, 2026)

Done on `main` at 16b4f38, merged into the contact lane (specs 04 and 05). The PRD above is
unchanged apart from removing the customer's name and employer.

### What has landed

| Spec                       | On `main`                                                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 00 Foundation              | Contracts landed with the loads and study-types foundations (`contact.set`, `connector.add`, error, problem and check ids; `KindNotAvailable` replaces `ConnectionNotAvailable`). The nine deck spikes are in `benchmarks/spikes/assemblies/`. |
| 01 Bodies and materials    | Landed (175ce18): named bodies, a material per body, no silent fusing of overlaps.                                                                                                                                                             |
| 02 Connection detection    | Landed (93313ee): touching, gap, coaxial, point and overlap pairs, each with a proposal and a reason.                                                                                                                                          |
| 03 Bonded ties             | Landed (2d3c2c6), with per-body balance (52c8589) and the Contact panel (6bf52ea, a80484e).                                                                                                                                                    |
| 04 Free pairs              | Not landed: a pair across a gap could be set free (separate meshes), but a touching pair was refused ("this build cannot yet mesh touching parts apart"). Built in this lane.                                                                  |
| 05 Contact                 | Not landed: `contact` was declared with `available: false`. Built in this lane.                                                                                                                                                                |
| 07, 08 Connectors and bolt | Not on `main`; the parallel lane is building them.                                                                                                                                                                                             |

### Solver build

- Every platform ships CalculiX 2.24 (`ccx -v`: "This is Version 2.24").
- macOS arm64 and Linux x64 bundle the PaStiX build (PaStiX 6.4.0, `scripts/build-ccx-pastix.sh`,
  `packaging/src/solvers.ts`); this machine's is dated December 8, 2026. macOS x64 ships
  conda-forge's SPOOLES-only ccx until someone builds PaStiX on an Intel Mac. Windows x64 ships
  conda-forge's `calculix=2.24` (SPOOLES and the iterative solvers; conda-forge has no PaStiX for
  win-64), whose runtime test (`packaging/WINDOWS-TEST.md`) has not been run.
- Shipping PaStiX with GPL-2.0 CalculiX rests on the founder's decision of 2026-12-07 while the
  licence question is with CalculiX's author.

### The December 7 spikes, run again

`bun run --cwd benchmarks spikes:assemblies` on both builds: every verdict is unchanged (exit 0).
Face-to-face penalty contact on C3D10 (`s2s-c3d10`) still carries 1000 N over 100.0 mm² at 10.0 MPa
in 6 increments and 12 iterations; mortar still prints no CF and is still not adopted;
`contact-determinism`, `hard-is-linear`, `tie-c3d10-gap` and `spring-plain-nodes` still pass;
`clearance-negative`, `beam-rotation-equation` and `pretension-beam` still fail as asked, and their
stand-ins still pass.

### Gaps between the specs and this PRD, and how this lane closed them

1. **Spec 09's statics identity was wrong** (PRD decision 2). For one plate, with positive
   magnitudes, bolt tension equals contact compression plus the external pull:
   `F_bolt − F_contact = F_ext`. The spec's `F_bolt + F_contact − F_ext = F_i` gives
   2 F_i + (2C − 2) F_ext. Corrected in `09-bolt-pretension.md`.
2. **Contact in modal, buckling and thermal studies.** The specs planned to solve a contact pair
   as bonded with a note (`asBonded`); the PRD (decision 4) wants explicit opt-in or a refusal.
   This lane refuses it before the run, naming the static study as the one that solves contact.
   An explicit opt-in is not built.
3. **Two steps.** Spec 05 writes two steps whenever a pair has friction. Measured on ccx 2.24, an
   empty first step at zero load chatters (7 increments, up to 23 iterations, a 1e-6 tail
   increment) where the loaded step takes 6 and 12. So the deck writes a first step only when a
   part has cards for it (`DeckPart.firstStep`: preload, spec 09; fit, spec 06), every step must
   reach its full load, and the run reports the step it is in.
4. **Contact and PaStiX.** With PaStiX, ccx 2.24 kept growing over a contact solve's iterations
   until the 19.3 GB memory cap stopped it: a frictional block after 120 iterations, a
   frictionless line contact after 30. SPOOLES solved both decks. Every contact solve uses
   SPOOLES. Not in any spec; worth a look at the Windows and Linux builds.
5. **Specs not met in this lane.** Spec 05's derived slave refinement (0.75 × the master's size;
   a ball of R/10 for point contacts) is not built: the Hertz cases refine with `mesh.refine`. The
   contact pressure plot (`contactPressure` in the field catalogue) waits for a public source for
   its name (CLEAN-ROOM); results show peak pressure and state per pair in a table. Spec 04's
   overlap for a free pair that started apart is not measured (only pairs that touched).
   Cattaneo–Mindlin partial slip is recorded as a pending benchmark: it needs loads applied in
   order (spec 09's steps) and a finer patch than the re-solve's node budget.
6. **Hertz sphere on a flat does not pass (PRD §9).** CalculiX 2.24's face-to-face contact never
   closes from a single point of touch under a force: no contact element forms in any iteration,
   the sphere is held only by the stabilising springs, and the run is refused (correctly, with
   "the contact never closed"). The line contact (Hertz cylinder) passes. The sphere case is
   recorded as pending with its tolerances unchanged; it needs a first step that presses the
   bodies together, which spec 09's two-step loading brings. **Founder decision needed** if the
   sphere must pass before M1 closes: build that pressing step now in this lane, or accept the
   cylinder and the patch test for M1.
7. **Platform track (PRD A10).** Untouched here: the Windows and Linux packaged contact runs wait
   on the platform lane.
