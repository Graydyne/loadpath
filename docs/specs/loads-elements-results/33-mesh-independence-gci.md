# 33 · Mesh independence by Grid Convergence Index

Adds a three-mesh study to the trust checks in RESULTS-METHOD ("Convergence"). PARITY MS-6
(A-converge). Effort **M**.
Lane: speed (after 30; uses 31's submodels when they land, does not wait for them).

## 1. Goal and user story

- **Dev** has a bracket that reads "Holds: safety factor 2.3 against a target of 2". His
  reviewer asks for a mesh-independence study, the thing a report to a customer has to show.
  He presses Check mesh independence. Loadpath solves the same setup on two coarser meshes made
  from the same size field, and the verdict card now says "Safety factor 2.3, within 2.2 to 2.4
  from the mesh (three meshes, order 1.9)". The report has a table of the three meshes.
- **Lena**'s part has a sharp inside corner she has not filleted. The study says plainly: "The
  peak stress at the inside corner keeps rising as the mesh gets finer (118, 141, 172 MPa): it
  has no mesh-independent value. The trusted peak away from it is mesh independent within 3 %."
  No band is given for the corner.
- **An agent** calls `study_run {"converge": true}` and reads a `meshStudy` block with the three
  values, the observed order, the band, and a status it can branch on.

## 2. Legacy vs Loadpath route

Legacy: the user copies the study three times, sets three element sizes by hand, runs each, and
plots the peak against element count in a spreadsheet. Most stop at "the last two runs were close".
Few compute an order or a band, and nobody checks that the three meshes are refined the same way
everywhere, so local mesh controls often make the coarse mesh finer at the hot spot than the
"fine" one.

Loadpath: one command. The three meshes come from one size field multiplied by a factor
everywhere, so the refinement is systematic by construction. The quantities are the ones the
verdict reports, read over the same trusted region on every mesh. The method is Roache's Grid
Convergence Index in the procedure Celik et al. set out for ASME, with Loadpath's rules for when
the numbers do not support a band.

## 3. Method

### 3.1 What it converges

The verdict's own numbers, each read exactly as the verdict reads it:

| Quantity              | Read as                                                                              | Formal order p_f |
| --------------------- | ------------------------------------------------------------------------------------ | ---------------- |
| Peak von Mises        | `peaks.vonMises.value`: averaged nodal von Mises, maximum over trusted surface nodes | 2                |
| Minimum safety factor | `peaks.safetyFactor.min` = yield / that peak, so it carries the peak's relative band | 2                |
| Maximum displacement  | `peaks.displacement.value` over the whole part                                       | 2                |

The safety factor is not converged separately: it is yield divided by the peak, so its relative
band is the peak's, and its interval is yield / (peak × (1 ± GCI)). Displacement is converged
only by the global variant (3.4), because refining one region does not refine what controls a
whole-part displacement.

**The trusted region is fixed across the three meshes.** The singularity check runs on the
verdict's mesh (the finest of the three) and its excluded regions are reused on the two coarser
meshes, not detected again. This works because the exclusion distance is geometric (0.4 t,
RESULTS-METHOD "How far from a singularity"), not a count of elements. The maximum is then taken
over the same set of the part on every mesh, so the three numbers are values of one functional,
which is what Richardson extrapolation assumes. If the regions were detected again on each mesh,
a hot spot excluded on one mesh and kept on another would make the sequence jump for reasons that
have nothing to do with discretisation.

Formal order. C3D10 interpolates displacement quadratically, so strain and stress converge as
h² in the energy norm for a smooth solution (G. Strang and G. J. Fix, _An Analysis of the Finite
Element Method_, Prentice-Hall, 1973, ch. 3). Point values of displacement often converge
faster, but Loadpath takes 2 for all three quantities. The order only sets the window in 3.3,
and using the lower value is the cautious choice.

### 3.2 The three meshes

- **One size field, three factors.** The verdict's mesh has a size field: the global size, the
  automatic hole, fillet, thin-wall and curvature refinements, the singularity check's hot-spot
  refinement and the user's `mesh.refine` items, after the octave rounding in `auto-mesh.ts`.
  The study multiplies that final field by r and by r², with r = 1.5. Multiplying the inputs
  instead would let the octave rounding snap some sizes and not others, and the refinement would
  stop being systematic.
- **Coarser, not finer, by default.** The verdict's mesh is mesh 1 (fine). Meshes 2 and 3 have
  about 1/3.4 and 1/11 of its elements, so the study costs about 0.4 of a solve, not 8 solves.
  The band is then on the number the verdict already shows. Celik et al. ask for r above 1.3;
  1.5 keeps the coarsest mesh at under half of the fine mesh's resolution.
- **Effective size measured, not assumed.** Gmsh does not hit sizes exactly, so h is measured on
  each mesh as Celik et al. define it for 3D, h = (ΣΔVᵢ / N)^(1/3), over the elements in the
  **measuring ball** (below) for stress quantities and over the whole part for displacement. The
  ratios r₂₁ = h₂/h₁ and r₃₂ = h₃/h₂ are the measured ones, and the order equation handles
  unequal ratios.
- **Measuring ball**: centred on the verdict's governing point, radius 2 × the coarse mesh's
  local element size there. It is fixed in space across the meshes.
- **Systematic or refused.** A coarsened mesh is not systematic if any rule had to be clamped to
  make it: the element budget's floor, the "at least one quadratic element through every thin
  wall" rule, or a feature that the coarse size no longer resolves (fewer than 6 elements round a
  hole or fillet that the governing point lies on). Then the study runs the finer triplet instead
  (fine = verdict mesh, meshes at h/r and h/r²), within the caps in 3.5. If that does not fit
  either, it reports `"unavailable"` with the reason and no number.

### 3.3 The computation (Celik et al. 2008)

With φ₁, φ₂, φ₃ on the fine, medium and coarse meshes:

1. ε₂₁ = φ₂ − φ₁, ε₃₂ = φ₃ − φ₂, s = sign(ε₃₂ / ε₂₁).
2. The observed (apparent) order p solves
   p = |ln|ε₃₂/ε₂₁| + q(p)| / ln r₂₁, with q(p) = ln((r₂₁^p − s) / (r₃₂^p − s)),
   by fixed-point iteration from q = 0 (at most 50 steps, to 1e-6).
3. Extrapolated value φ_ext = (r₂₁^p φ₁ − φ₂) / (r₂₁^p − 1) (Richardson 1911, in the
   generalised form Roache 1994 gives).
4. Approximate relative error e_a = |(φ₁ − φ₂) / φ₁|.
5. GCI on the fine mesh: GCI₂₁ = F_s e_a / (r₂₁^p − 1), with F_s = 1.25 (Roache's factor
   for three or more meshes with an observed order).

**What counts as a result.** Loadpath gives a band only when the numbers support one. It checks
the cases in order, and the first that applies decides:

| Case                 | Test                                                                                | Status          | What it says (stress example)                                                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Too small to measure | \|ε₂₁/φ₁\| and \|ε₃₂/φ₂\| both ≤ 0.5 %                                              | `independent`   | "Mesh independent: the peak stress changed by 0.2 % and 0.3 % across three meshes, within the noise of re-meshing." No order, no band; the larger change is reported. |
| Oscillating          | s < 0                                                                               | `oscillating`   | "The peak stress went up then down across the three meshes (51.2, 53.0, 52.4 MPa). Its change is not steady, so no error band can be given. The spread is 3.4 %."     |
| Diverging            | \|ε₃₂\| ≤ \|ε₂₁\| (the change grows as the mesh gets finer), or p does not converge | `diverging`     | "The peak stress keeps rising as the mesh gets finer (118, 141, 172 MPa): it has no mesh-independent value here."                                                     |
| Too slow             | p < 0.5 p_f (below 1)                                                               | `notAsymptotic` | "The peak stress is settling, but more slowly than these elements should (order 0.6, expected 2). The meshes are not yet fine enough for an error band."              |
| Too fast             | p > 1.5 p_f (above 3)                                                               | `notAsymptotic` | "The peak stress changed faster than these elements can converge (order 4.8): the changes are mostly re-meshing noise, so no error band can be given."                |
| Converged            | otherwise                                                                           | `band`          | "Safety factor 2.3, within 2.2 to 2.4 from the mesh (GCI 3.1 %, order 1.9)."                                                                                          |

In the `band` case the order used in step 5 is min(p, p_f). Roache recommends this cautious
limit when the observed order is above the formal one.

**Asymptotic range.** The textbook test, GCI₃₂ / (r₂₁^p GCI₂₁) ≈ 1 (Roache 1994), always
passes when p is computed from the same three values. With equal ratios it reduces to φ₁/φ₂, so
it shows nothing. Loadpath's asymptotic test is instead the window on p in the table (0.5 p_f
to 1.5 p_f), which needs the observed behaviour to look like the elements' formal behaviour.
The classic ratio is still reported in the JSON for people who expect it, labelled as such.

The 0.5 % noise floor: unstructured tetrahedral meshes made at different sizes are not nested,
so the same size field gives slightly different peaks from re-meshing alone. 0.5 % is a starting
value to be measured in phase 1 (§9: five seeds of the same size on `plate-hole-kt-peak`, take
3 × the standard deviation) and fixed in a constant.

### 3.4 Global or region of interest

- **Global** (default): the whole size field is scaled. All three quantities are converged.
- **Region** (`region: "peak"`): only the size field inside a ball of radius 4 × the local
  feature size around the governing point (spec 31's region rule) is scaled. Outside it the mesh
  is the verdict's. Cheaper for the finer triplet. Converges peak stress and safety factor only.
  When spec 31 has landed, the two extra meshes of a region study are submodels driven by the
  fine global solve, with 31's Saint-Venant validity check. Until then they are full solves with
  only the ball refined.

### 3.5 Cost limits

- Coarser triplet: two extra mesh-and-solve passes at 1/3.4 and 1/11 of the fine mesh. No
  singularity re-solve on them (regions are reused). Budget: ≤ 0.5 × the fine run's mesh plus
  ccx time. At spec 30's 200k reference that is ≤ 17 s, measured by 30's gate as a new stage
  `meshStudy`.
- Finer triplet (only when the coarse one is refused, or asked for with `finer: true`): the
  finest mesh must pass the existing `MeshTooLarge` memory estimate and stay within 8 × the
  verdict mesh's nodes. Otherwise it is `unavailable`: "A finer mesh study needs about 1.6 million
  elements, more than this computer can solve. Use a region study around the weakest spot." The
  fix is the region variant.
- Cancelling (`study.cancel`) stops the study and keeps the verdict as it was.

### 3.6 How it fits with the checks that exist

It adds to them and replaces none:

- **ZZ error estimate** (RESULTS-METHOD, "The error estimate"): one mesh, says where the mesh is
  too coarse, in energy terms, as a ratio, never a percentage of the peak. Unchanged. The mesh
  study report says where the indicator was largest on each mesh, so the two can be read together.
- **Singularity check and local re-solve**: decides which regions are trusted. The mesh study
  takes its regions as given. It also confirms them: in `diverging` per-region output (§5), each
  excluded region's own peak over the three meshes is listed, and a region whose peak settles
  (status `band` or `independent`) is flagged "excluded as a singularity but settles across three
  meshes", a hint that the classification was cautious. It never un-excludes anything by itself.
- **Convergence check** (two meshes, 10 % limit): stays on every run, unchanged. The mesh study
  is the stronger, on-demand test. When both exist, the convergence check's message adds one
  sentence pointing to the mesh study's result. Neither overrides the other's status.
- **H1 adaptive loop** (PARITY MS-6, W7-design, not built): refines where the error estimate
  says until a target is met. The mesh study does not refine adaptively. It measures the
  number on the mesh it is given, so it can check the loop's final mesh when H1 lands.

## 4. Contracts

- Command `study.converge` (mutating: no, recorded in history: no, like `study.sweep`):
  `{ cmd: "study.converge", region?: "part" | "peak", finer?: boolean }`. Defaults `part`,
  `false`.
- `contracts/src/results.ts`:
  - `QUALITY_CHECK_IDS` gains `"meshIndependence"`. Its check is absent until a study has run on
    the current results.
  - `MeshStudySchema` on the static summary (`meshStudy: optionalKey`):
    `{ region, meshes: [{ h, nodes, elements, factor }] (fine first), quantities: [{ quantity:
"vonMises" | "safetyFactor" | "displacement", values: [φ₁, φ₂, φ₃], status: "band" |
"independent" | "oscillating" | "diverging" | "notAsymptotic" | "unavailable", order: number |
null, gci: number | null (a fraction), extrapolated: number | null, interval: [lo, hi] | null,
asymptoticRatio: number | null, message }], excluded: [{ region, values, status }], reason:
string | null }`.
  - `interval` and `gci` are non-null exactly when status is `band`: a schema refinement, so a
    band cannot be written without its status.
- Problem codes: none (it runs after a solve). Errors: `MeshStudyUnavailable` (no up-to-date
  results, or analysis is not static).
- `StageTimings` gains `meshStudy: { meshMs, solveMs }`.

## 5. Results, verdict and trust impact

- **Verdict.** The outcome is never changed by the study: criteria are still judged on the
  fine-mesh value. When the status is `band`, `verdict.detail` gains the interval ("within 2.2 to
  2.4 from the mesh"). When the target lies inside the safety factor's interval, the check
  `meshIndependence` warns: "The target of 2 is within the mesh error band (1.95 to 2.15): the
  verdict could change on a finer mesh." The fix is the finer triplet.
- **The check**: pass for `band` and `independent`. Warn for `oscillating`, `notAsymptotic`,
  `unavailable` and a target inside the band. Fail for `diverging` on a trusted quantity: a
  trusted peak that diverges means a singularity was missed, and the result reads "Not trusted",
  as a failed convergence check does. Diverging inside an excluded region is expected and is
  reported only in `excluded`.
- **Stale**: any setup change clears `meshStudy` with the results it belongs to.
- **Text and report**: one formatter (`formatMeshStudy`, `packages/text`) writes the sentence
  for the app, MCP, CLI and the report. The report gains a "Mesh independence" section with the
  table: mesh, effective size, elements, each quantity, then order, GCI and band. Every reason
  for no band is in words. The words "percentage error of the peak" are not used. The GCI is
  "an error band on this number from the mesh", in line with RESULTS-METHOD's rule on the error
  indicator.
- **RESULTS-METHOD** gains a section "Mesh independence (three meshes)" with 3.1 to 3.3 and the
  citations.

## 6. Study file changes

None: the study is on demand and its result is part of the results, which are not saved
(open question G1 asks about saving it).

## 7. Mesher and solver

- `mesher-gmsh`: `mesh_step.py` takes a `size_factor` applied to the final size field (global
  size, every field's size, and the curvature size). The `auto-mesh.ts` plan reports whether any
  clamp was hit at that factor (§3.2 refusal).
- Solver: no deck change. The two runs are ordinary static decks (or 31's submodel decks in the
  region variant). The pipeline reads the three results with the fine run's trusted mask mapped
  by position: a node is trusted when it is outside every excluded region, a geometric test that
  needs no node correspondence.
- Effective h: computed from the element volumes the reader already has.
- Threads and `nice`: the two extra solves run one after the other, never in parallel, under
  the solver thread cap (spec 32).

## 8. UI and agents

- **App**: on the verdict card's quality list, "Check mesh independence" (a button on the
  `meshIndependence` row, also in the Run menu). Progress shows "Mesh study: medium mesh",
  "coarse mesh". Afterwards the row shows the sentence. A small table opens from it: three rows,
  no chart (three points do not make a useful chart).
- **Agents**: `study.converge` on the CLI (`loadpath converge [--region peak] [--finer]`). In MCP
  it rides on `study_run` as `converge: true` (plus `region`, `finer`), as `mesh: true` already
  rides for meshing. That adds about 160 characters to `study_run` and no new tool, inside the
  `TOTAL` cap in `packages/mcp/test/agent-interface.test.ts` (28,070 of 30,000 today). The
  description sentence: 'With converge: true, solve two coarser meshes too and report whether
  the verdict's numbers are mesh independent (three-mesh GCI); needs up-to-date results.' The
  reply is the summary with `meshStudy` filled in, so `results_summary` returns it afterwards.
- `agent-parity.test.ts` gains the button and the command.

## 9. Verification

Every case runs through the product as the benchmarks do (`benchmarks/src/run.ts`), with
`study.converge` after `study.run`. Expected behaviour, not tuned thresholds:

| Case                                                                        | Quantity                                            | Expected                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plate-hole-kt-peak` (uniform mesh, smooth stress concentration)            | Trusted peak von Mises at the hole edge             | Status `band`, order in [1.5, 3], GCI ≤ 3 %. The interval contains the case's own run at h/2 (a fourth, finer mesh solved only for the test), which is what the band claims. φ_ext is within 2 % of Howland's 31.35 MPa plus the documented 3D mid-plane offset (+1.7 %). |
| `plate-hole-kt` (refined hole, coarse plate)                                | Same                                                | Status `band` or `independent`. Its interval overlaps `plate-hole-kt-peak`'s. Shows that the refinement multiplier keeps a locally refined mesh systematic.                                                                                                               |
| `cantilever-end-load`                                                       | Max displacement (tip)                              | Status `band` or `independent`. φ_ext within 1 % of Timoshenko's 0.19193 mm. The fixed root's singular edges are excluded from stress and do not stop the displacement converging.                                                                                        |
| `examples/l-bracket.step` sample (fixed bolt holes: singular support edges) | Trusted peak, and each excluded region              | Trusted peak: `band` or `independent`, consistent with `benchmarks/sample-verdicts.json` (safety factor 4.42 to 4.46 across presets). Each excluded region: `diverging` or `notAsymptotic`, never `band`. This is the separation the trusted region exists to make.       |
| `examples/robot-arm-link.step` (peak on a fillet, no singularity)           | Trusted peak                                        | `band`, safety factor interval contains 3.72.                                                                                                                                                                                                                             |
| `nafems-le1`                                                                | Peak σ at D (the peak of the part)                  | `band`. φ_ext within 1 % of 92.7 MPa.                                                                                                                                                                                                                                     |
| Noise floor (phase 1)                                                       | `plate-hole-kt-peak` at one size, five mesher seeds | Sets the 0.5 % constant (3 σ), recorded in REPORT.md.                                                                                                                                                                                                                     |

Implementation checks against the paper: the computation reproduces the worked example table in
Celik et al. 2008 (all locations, to the digits printed), including its oscillating entries.

## 10. Tests

- `packages/study/test/gci.test.ts` (pure, at the module boundary `meshStudyOf(values, h)`):
  - Synthetic φ = φ₀ + C hᵖ for p = 1, 2, 3 with unequal ratios: order recovered to 1e-6,
    φ_ext = φ₀.
  - Oscillating, diverging, too slow (p = 0.4), too fast (p = 5) and within noise each give their
    status and **no** interval (the schema refinement makes an interval without `band`
    impossible to write; the test checks the message names the three values).
  - Celik et al.'s worked table.
  - p above 2 uses 2 in the GCI.
- `packages/mesher-gmsh/test/size-factor.test.ts`: the factor scales every field; a factor that
  would hit the budget floor or the thin-wall rule is reported as a clamp.
- `apps/server/test/mesh-study.test.ts`: excluded regions reused, not detected again (a spy on
  the singularity check is called once); the trusted mask applied by position; cancel restores.
- `apps/server/test/run-check-agree.test.ts`: `MeshStudyUnavailable` without results.
- MCP: budget test unchanged in its caps; `converge: true` round-trips.
- Benchmarks: the §9 rows as `meshStudy` checks in each `case.json` (opt-in with
  `bun run bench -- --mesh-study`, since it multiplies the suite's time by about 1.4).

## 11. Files touched and owned

New: `packages/study/src/gci.ts`, `apps/server/src/pipeline/mesh-study.ts`,
`packages/contracts/src/commands/study-converge.ts`, `packages/text/src/mesh-study.ts`, report
section. Edited: `contracts/src/results.ts` (schema, check id, timings), `mesh_step.py` and
`auto-mesh.ts` (size factor and clamp report), `mcp/src/tools/results.ts` (`study_run`
arguments), `cli` command, verdict card row, `docs/RESULTS-METHOD.md` (one section),
benchmark cases.

## 12. Dependencies and effort

After 30 (stage timing). Uses 31 when present for the region variant. **M**: the computation is
small; the work is the size-factor plumbing, the reused trusted mask, and the verification runs.

## 13. Open questions

- G1: Run the coarser triplet on every run ("trusted" mode, about +40 % run time), or keep it on
  demand (proposed)? A middle way is a study setting `meshStudy: "always"` that is off by default.
- G2: Judge the criteria on the band's worst end (conservative) instead of the fine value, when
  a band exists? Proposed: no, warn when the target is inside the band (§5).
- G3: Save the last mesh study in the study file so a report can be regenerated without
  re-solving?
- G4: With four or more meshes, Eça and Hoekstra's least-squares procedure is more robust to
  scatter than three-mesh GCI. Add it as a follow-up `meshes: 4`?

## References

Checked against OpenAlex (DOI or title match) on 2026-12-08 unless marked otherwise.

- L. F. Richardson, "The approximate arithmetical solution by finite differences of physical
  problems involving differential equations, with an application to the stresses in a masonry
  dam", _Phil. Trans. R. Soc. Lond. A_ 210 (1911) 307–357, doi:10.1098/rsta.1911.0009.
- P. J. Roache, "Perspective: a method for uniform reporting of grid refinement studies",
  _J. Fluids Eng._ 116 (1994) 405–413, doi:10.1115/1.2910291. Source of the GCI, F_s = 3 for
  two meshes and 1.25 for three or more, and the asymptotic ratio.
- P. J. Roache, "Quantification of uncertainty in computational fluid dynamics", _Annu. Rev.
  Fluid Mech._ 29 (1997) 123ff., doi:10.1146/annurev.fluid.29.1.123.
- P. J. Roache, _Verification and Validation in Computational Science and Engineering_, Hermosa,
  1998 (OpenAlex W2149493559).
- I. B. Celik, U. Ghia, P. J. Roache, C. J. Freitas, H. Coleman and P. E. Raad, "Procedure for
  estimation and reporting of uncertainty due to discretization in CFD applications",
  _J. Fluids Eng._ 130 (2008) 078001, doi:10.1115/1.2960953. The five-step procedure in 3.3, h
  for 3D meshes, r > 1.3, and the treatment of unequal ratios. The DOI and title are checked;
  the author list is from the paper's byline, which OpenAlex does not list.
- L. Eça and M. Hoekstra, "A procedure for the estimation of the numerical uncertainty of CFD
  calculations based on grid refinement studies", _J. Comput. Phys._ 262 (2014),
  doi:10.1016/j.jcp.2014.01.006 (G4).
- W. L. Oberkampf and C. J. Roy, _Verification and Validation in Scientific Computing_,
  Cambridge University Press, 2010, doi:10.1017/CBO9780511760396. Observed order and
  asymptotic range.
- G. Strang and G. J. Fix, _An Analysis of the Finite Element Method_, Prentice-Hall, 1973
  (OpenAlex holds only a review of it, W2140505128). The formal order of quadratic elements.
- ASME V&V 20-2009, _Standard for Verification and Validation in Computational Fluid Dynamics
  and Heat Transfer_, and ASME V&V 10-2006, _Guide for Verification and Validation in
  Computational Solid Mechanics_. **Not verified**: standards are not indexed in OpenAlex. Cited
  for the GCI's role as the numerical uncertainty u_num in a validation and for solid-mechanics
  practice. Nothing in this spec depends on their text beyond what Roache and Celik et al. give.
- G. B. Sinclair, "Stress singularities in classical elasticity—I", _Appl. Mech. Rev._ 57
  (2004) 251–297, doi:10.1115/1.1762503. Why a singular peak has no converged value (the
  `diverging` case).

The derivations in 3.3 were worked from Roache 1994 and Celik et al. 2008. The Adaline textbook
corpus holds no numerical-analysis or finite-element text, so none of them could be checked
against a textbook there. The full text of Celik et al. could not be fetched for this spec
(publisher returned 403). The equations follow the published procedure as widely reproduced,
and the §10 test against the paper's worked table is how the implementation will be held to it.
