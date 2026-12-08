# 05 Steady-state thermal (ST-4, PRD N1)

Fills the wave 0 `thermal` stub: the temperature field a part settles to under the thermal
boundaries of 04.

## 1. Goal and user story

- **Maya:** the heat sink from 04 runs and reads: "Holds: the hottest point is 71 °C, under the
  85 °C limit, at the bottom of the base under the power stage. 15.0 W in; 13.1 W leaves by
  convection and 1.9 W by radiation." Quality: trusted; heat balance 0.01 %; peak temperature
  moved 0.2 °C on a finer mesh; convection h settled in 3 passes.
- **Agent:** `study.set {"analysis": {"type": "thermal"}, "maxTemperature": "85 °C"}`, runs,
  reads the `boundaries` table to explain where the heat goes, and sweeps fin height with
  `--assert "tmax<85"`.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                        | Loadpath instead...                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read a temperature contour and a max value with no judgement.                        | Judges the hottest point against the user's limit, names where it is in words, and states the heat budget: what goes in and through which boundary it leaves.                                                                                                       |
| Trust the result without checking energy conservation.                               | Checks heat in = heat out within 0.1 % (the thermal analogue of the equilibrium check), with the flux into fixed-temperature faces read from the solver and the convection and radiation computed from the solved field.                                            |
| Not notice that the answer hinges on a guessed h.                                    | Reports the h used per face group and its source, and when the result is sensitive (the hottest point would move more than 10 % of its rise if h changed by 30 %) says so: "The result depends mostly on the still-air h on the fins; a fan would change it a lot." |
| Interpret heat-flux peaks at re-entrant corners next to a fixed temperature as real. | Treats them like stress singularities: the flux at a sharp inside corner between a fixed-temperature face and an insulated face grows with refinement; the flux plot hatches it and no flux number is quoted there.                                                 |

What CalculiX cannot do and what stands in: temperature-dependent h (stand-in: Picard loop, 04);
contact conductance between bodies needs `*GAP CONDUCTANCE` with contact pairs, which belongs to
the assemblies specs (bonded bodies share nodes and conduct perfectly, which the summary says
when there is more than one body).

## 3. Contracts

Settings stay as wave 0 declared them: `{ type: "thermal", criteria: { maxTemperature } }`. Commands:

```jsonc
{ "cmd": "study.set", "analysis": { "type": "thermal" } }
{ "cmd": "study.set", "maxTemperature": "85 °C" }
{ "cmd": "results.render", "field": "temperature" }
{ "cmd": "results.render", "field": "heatFlux" }
{ "cmd": "results.probe", "at": "hole1" }          // temperature and flux at the faces
{ "cmd": "results.list", "path": { "from": [0,0,0], "to": [0,0,10] }, "fields": ["temperature"] }
```

`results.probe` and `results.list` read the type's fields from `ANALYSIS_FIELDS.thermal`
(`temperature` °C, `heatFlux` W/m² magnitude and its components). `ThermalSummary` moves to
`packages/contracts/src/results/thermal.ts` and grows:

```ts
temperature: { max: ResultLocation; min: ResultLocation; unit: "°C" }
heatFlux: { max: ResultLocation | null; unit: "W/m^2"; excluded: Place[] } // null when every peak is singular
boundaries: {
  itemId: string; name: string
  heat: number                       // W, + into the part
  convection: { hMin: number; hMax: number; correlation: string | null } | null // W/(m²·K)
}[]
balance: { in: number; out: number; residualPct: number }     // W
picard: { passes: number; settled: boolean } | null          // null when no correlation h
sensitivity: { item: string; risePct: number } | null        // the boundary the result hinges on
convergence: { first: number; refined: number; changeK: number } | null
```

MCP: the render field enum grows by two (00's budget); no new tool.

## 4. ANALYSIS_KIND entry and study file

```ts
thermal: {
  title: ANALYSIS_TITLE.thermal,
  available: true,
  items: { support: "ignored", load: "ignored", refine: "used", thermal: "required" },
  outcomes: ["holds", "fails", "unchecked", "refused"],
  checks: ["mesh", "solver", "heatBalance", "convergence"],
  defaults: { type: "thermal", criteria: noCriteria("thermal") },
},
```

Pre-solve: `NoMaterial`, `NoConductivity` (01), `NoThermal`, `NoHeatPath` (04). Supports and
loads stay on the study (ignored) so that switching to Thermal stress reuses them. Study file v4,
no new keys.

## 5. Mesher needs

The static mesh: CalculiX treats C3D10 as a heat element in a heat step (dof 11), so the same
`mesh.bin` serves heat and stress (which 07 relies on, node for node). Thin-wall refinement is
kept: through-thickness gradients matter for thermal stress. The convergence re-solve refines
the faces around the hottest point at half size, as the singularity re-solve does for stress.

## 6. Solver deck

`packages/solver-calculix/src/steps/heat.ts` fills `STEPS.heat`:

```
** model as static, plus: **
*MATERIAL, NAME=M1
*ELASTIC
69000., 0.33
*CONDUCTIVITY
0.167
*SOLID SECTION, ELSET=EALL, MATERIAL=M1
*PHYSICAL CONSTANTS, ABSOLUTE ZERO=-273.15, STEFAN BOLTZMANN=5.670374E-11
*INITIAL CONDITIONS, TYPE=TEMPERATURE
NALL, 25.
*STEP
*HEAT TRANSFER, STEADY STATE, SOLVER=PASTIX
1., 1.
** thermal items (04) **
*NODE FILE
NT
*EL FILE
HFL
*NODE PRINT, NSET=TFIX1, TOTALS=YES
RFL
*END STEP
```

- `*INITIAL CONDITIONS` sets the starting guess to the mean ambient (radiation is nonlinear and
  converges faster from a sensible start; manual §7.73: heat transfer is always solved as
  nonlinear).
- Outputs: `NT` (nodal temperature), `HFL` (heat flux, extrapolated to nodes like S), `RFL` per
  fixed-temperature set with totals, which is the heat through that boundary (manual §7.96 and
  §7.98).
- Readers: the `.frd` `NDTEMP` block and `FLUX` block; the `.dat` RFL totals. Missing or NaN is
  `ResultsUnreadable`.
- The Picard loop (04) lives in the server pipeline (`kinds/thermal.ts`): it calls `solve("heat")`
  up to 6 times, re-using the same mesh and changing only the `*FILM` values.

## 7. Results, plots, verdict and trust checks

**Heat budget.** Heat through each boundary item: fixed temperature from `RFL` totals;
convection ∫ h (T − T∞) dA and radiation ∫ εσ(θ⁴ − θ∞⁴) dA over the item's faces, integrated
from the solved nodal temperatures with the same quadratic-face quadrature `loads.ts` uses (7
points per 6-node face); flux and power as applied. In = sum of positive, out = sum of negative.

**Trust checks.**

| Check         | Rule                                                                                                                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `heatBalance` | abs(in + out) / max(abs(in), abs(out)) ≤ 0.1 % pass, ≤ 1 % warn, else fail (refused). Catches a deck that wrote a boundary on the wrong faces or an unconverged radiation iteration, since the integrals come from the field, not from the deck. |
| `convergence` | Peak temperature rise above the coldest ambient or fixed temperature on the refined mesh changes ≤ 2 % pass, ≤ 5 % warn, else fail ("Not trusted").                                                                                              |
| `solver`      | ccx warnings; a Picard loop that did not settle warns, naming the faces.                                                                                                                                                                         |
| `mesh`        | As static.                                                                                                                                                                                                                                       |

**Flux singularities.** A heat-flux hot spot on a sharp concave edge where a fixed-temperature
face meets another face is treated like a stress singularity (the same edge classification and
0.4 t exclusion distance from RESULTS-METHOD, `exclusion.ts`): excluded from `heatFlux.max`,
hatched in the plot, listed in `excluded`. Temperature itself is never singular here and is
always reported.

**Sensitivity.** When any convection item uses a correlation h, the pipeline re-solves once with
that item's h × 1.3 (one extra heat solve, cheap) and reports the change in the hottest point's
rise. Above 10 %: a note naming the item. This is what tells a person whether the guessed
environment drives the answer.

**Verdict.**

| Outcome   | Headline                                                                                              |
| --------- | ----------------------------------------------------------------------------------------------------- |
| holds     | "Holds: the hottest point is 71 °C, under the 85 °C limit."                                           |
| fails     | "Fails: the hottest point is 93 °C, 8 °C over the 85 °C limit."                                       |
| unchecked | "The hottest point is 71 °C." with a `maxTemperature` fix placeholder                                 |
| refused   | "No temperatures: heat in and out differ by 4 %, so the result is not trusted." (heat balance failed) |

`detail`: where the hottest point is, in place words, and the heat budget sentence ("15.0 W in;
13.1 W leaves by convection and 1.9 W by radiation."). Notes: properties at room temperature (01
open question), bodies conduct perfectly across shared faces, cavity radiation not modelled.

**Plots.** `temperature`: legend "Temperature (°C)" (or °F if the study's unit system says so),
rainbow, Max callout "Max 71.0 °C", Min callout; not deformed. `heatFlux`: legend "Heat flux
(W/m^2)", hatched excluded corners. Plot names confirmed against public sources before entering
`fields.ts` (PARITY rule).

**Metric** `tmax` (°C).

## 8. UI

- Verdict card: headline, mono row "71 °C · 15.0 W in · balance 0.01 %", caveats link.
- "Where the heat goes" opens from the card: one row per thermal item, W right-aligned, h range and
  correlation on hover. The same table is in the report.
- Temperature legend in the user's unit; probe labels "71.0 °C".

## 9. Verification

| Case                       | Model                                                               | Reference                                                                                                          | Tolerance            |
| -------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------- |
| `plane-wall-conduction`    | 100 × 100 × 20 mm slab, faces at 100 °C and 20 °C, sides insulated  | Linear profile, T(x) and q = kΔT/L, Incropera §3.1                                                                 | 2 % of the 80 K span |
| `slab-convection`          | Same slab, one face 100 °C, other face h = 25 W/(m²·K) to 20 °C     | Series resistance 1/(hA) + L/(kA), Incropera §3.1                                                                  | 2 % of span          |
| `heat-generating-slab`     | Slab with uniform volumetric heat, both faces at 20 °C              | Parabolic profile, Tmax = T_s + qL²/(8k) for wall thickness L, Incropera §3.5                                      | 2 % of rise          |
| `fin-convection`           | Straight pin fin, base 100 °C, convective tip, h = 25 W/(m²·K)      | Fin with convective tip, θ(x)/θb = [cosh m(L−x) + (h/mk) sinh m(L−x)] / [cosh mL + (h/mk) sinh mL], Incropera §3.6 | 2 % of span          |
| `cylinder-wall-conduction` | `lame-cylinder` geometry, inner 100 °C, outer 20 °C                 | T(r) = Ti − (Ti − To) ln(r/a)/ln(b/a), Incropera §3.3                                                              | 2 % of span          |
| `radiating-plate`          | Thin plate, one face 200 °C, other face radiating to 20 °C, ε = 0.8 | 1D balance kΔT/L = εσ(θs⁴ − θ∞⁴), solved by Newton in the formula                                                  | 2 % of span          |
| `nafems-t4` (if licensing) | NAFEMS T4, 2D conduction with convection                            | NAFEMS _Standard Benchmarks_ (1990), 18.25 °C at E                                                                 | 2 % of span          |

Each case also asserts heat balance ≤ 0.1 %. Field kind `temperature` is added to the benchmark
schema with the span-based tolerance from 00.

## 10. Tests at module boundaries

- `packages/solver-calculix/test/heat.test.ts`: deck snapshot; readers on a recorded `.frd` with
  NDTEMP and FLUX; RFL totals.
- `apps/server/test/thermal.test.ts` (real ccx): heat balance within 0.1 % on a part with every
  item kind; a Picard loop converges for still air; the sensitivity note appears when the fins'
  h decides the answer; a flux singularity at a fixed-temperature inside corner is excluded.
- `apps/server/test/run-check-agree.test.ts`: `NoHeatPath`, `NoConductivity`.
- Verdict table test; `--assert "tmax<85"` in the CLI; sweep column `tmax`.
- Agent parity: "Where the heat goes" rows and the plot menu map to `results.summary` and
  `view.set {plot}`.

## 11. Files touched and owned

Owns: `packages/contracts/src/results/thermal.ts`, `packages/study/src/analysis/thermal.ts`,
`packages/solver-calculix/src/steps/heat.ts`, `readers/heat.ts`,
`apps/server/src/pipeline/kinds/thermal.ts`, `heat-balance.ts` (new, shared with 07 and 08),
`packages/report/src/sections/thermal.ts`, `packages/text/src/summary/thermal.ts`,
`apps/web/src/components/results/Thermal*.tsx`, `scripts/demo-tour/16-thermal.json`, the
cases. One line in each per-type table; the temperature and heat flux entries in `fields.ts`.

## 12. Dependencies and effort

Depends on 00, 01 (conductivity), 04 (items). **Effort: M.**

## 13. Open questions

1. Sensitivity re-solve: always on when a correlation h is used (one extra heat solve), or on
   request?
2. Should a thermal study with no `maxTemperature` default to a limit from the material (for
   printed plastics, the glass transition from the datasheet) and say so?
