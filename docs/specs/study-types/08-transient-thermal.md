# 08 Transient thermal: temperatures over time (ST-5)

A new type, `transientThermal` ("Transient thermal", declared as a stub in 00): how a part heats
up or cools down from a starting temperature, under the thermal boundaries of 04.

## 1. Goal and user story

- **Maya** wants to know whether a 3D-printer hot-end mount reaches 60 °C in the first 10 minutes
  of a print. She sets Transient thermal, start 20 °C, duration 10 min, limit 60 °C, and reads:
  "Fails: reaches 60 °C after 6 min 40 s at the clamp screw, and 71 °C by 10 min. It would settle
  at about 84 °C." A time slider steps through the temperature plot; a small curve shows the
  hottest point against time.
- **Agent:** `study.set {"analysis": {"type": "transientThermal", "duration": "10 min",
"initialTemperature": "20 °C"}, "maxTemperature": "60 °C"}`, runs, reads `firstExceeds`
  (6 min 40 s) and `history`, then renders `{"field": "temperature", "time": "5 min"}`.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                                  | Loadpath instead...                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose a time step, an initial step and a maximum step, and learn by failure that a step too large for the mesh gives wiggles. | Chooses the steps itself: an initial step from the smallest element's diffusion time, automatic stepping with a cap on the temperature change per step (`DELTMX`), and a `timeStep` check that the result does not change when the cap is halved. |
| Read only the final state, or scroll a list of time points.                                                                    | Judges the whole history: the time a limit is first exceeded, the peak and when, and where the part was heading (the steady state, from one extra steady solve), so "it would keep heating" is never hidden by a short duration.                  |
| Not know whether the duration was long enough.                                                                                 | Compares the last time point with the steady state: "After 10 min the part is 72 % of the way to its settled temperature."                                                                                                                        |
| Guess the time constant.                                                                                                       | Reports the 63 % time of the hottest point ("reaches 63 % of its rise in 4 min 10 s"), the quantity a person can compare across designs.                                                                                                          |

What CalculiX cannot do and what stands in: heat loads that vary with time need `*AMPLITUDE` on
each card (supported, manual §7.2); this spec offers constant loads switched on at t = 0 and a
single "on for t₁, then off" profile, which covers warm-up and cool-down. The temperature-dependent
convection Picard loop of 04 cannot iterate inside a transient run; it uses h from the steady
solve's final pass (or the initial ΔT if that run is not done) and says so.

## 3. Contracts

```ts
// packages/contracts/src/analysis/transient-thermal.ts
ANALYSIS_SCHEMAS.transientThermal = Schema.Struct({
  type: Schema.Literal("transientThermal"),
  duration: DurationSchema, // 00: "10 min", "600 s"; > 0, ≤ 30 days
  initialTemperature: TemperatureSchema, // default 20 °C
  /** Heat loads stop after this time (cool-down). Absent: on for the whole duration. */
  heatOffAt: Schema.optionalKey(DurationSchema),
  criteria: criteria(["maxTemperature"]),
}).check(
  Schema.makeFilter(
    (a) =>
      a.heatOffAt === undefined ||
      a.heatOffAt < a.duration ||
      "heatOffAt must be before the end of the run.",
  ),
)
```

New optional `time` key (a `DurationSchema`) on `results.render`, `results.probe`,
`results.list` and `view.set`: refused on a run with no times; a time past the end names the
duration; between saved times the nearest saved time is used and the reply says which.

`TransientThermalSummary` (`results/transient-thermal.ts`, stub in 00):

```ts
times: number[]                                    // s, the saved instants
history: { time: number; max: number; min: number }[] // °C at every solver increment, for the curve
peak: { value: number; time: number; at: Place }
firstExceeds: { time: number; at: Place } | null  // first time max > maxTemperature
settled: { max: number; fraction: number } | null  // steady-state max and how far the run got (0..1)
timeConstant: number | null                        // s, 63 % of the rise of the hottest point
boundaries: ThermalSummary["boundaries"]           // heat per item at the last time
energy: { stored: number; in: number; out: number; residualPct: number } // J over the run
timeStep: { halvedChangeK: number } | null
```

MCP: `time` costs about 40 characters on `results_render` and `results_probe`; paid by the
README's trims.

## 4. ANALYSIS_KIND entry and study file

```ts
transientThermal: {
  title: ANALYSIS_TITLE.transientThermal,
  available: true,
  items: { support: "ignored", load: "ignored", refine: "used", thermal: "required" },
  outcomes: ["holds", "fails", "unchecked", "refused"],
  checks: ["mesh", "solver", "heatBalance", "timeStep"],
  defaults: { type: "transientThermal", duration: seconds(600), initialTemperature: ROOM_TEMPERATURE,
              criteria: noCriteria("transientThermal") },
},
```

Pre-solve: `NoConductivity`, `NoSpecificHeat`, density (01's `MATERIAL_NEEDS`), `NoThermal`.
`NoHeatPath` does not apply (a part with no way out heats without bound, which is a valid
transient), but the steady comparison is then skipped and the note says "With no way for heat
to leave, it keeps heating."

Study file v4: the type joins the analysis union (00 reserved it).

## 5. Mesher needs

The static mesh. The initial time step depends on the smallest element: `Δt₀ = h_min² / (6 κ)`
with κ = k/(ρc), from `mesh.bin`'s minimum edge length.

## 6. Solver deck

`packages/solver-calculix/src/steps/heat.ts` (05) grows a transient branch; `HeatRequest` gains
`transient: { duration: number; initial: number; heatOffAt: number | null; deltmx: number; times: number[] } | null`.

```
*MATERIAL, NAME=M1
*CONDUCTIVITY
0.167
*DENSITY
2.7E-09
*SPECIFIC HEAT
8.96E+08
*SOLID SECTION, ELSET=EALL, MATERIAL=M1
*INITIAL CONDITIONS, TYPE=TEMPERATURE
NALL, 20.
*TIME POINTS, NAME=TOUT
30., 60., 120., 240., 400., 600.
*STEP, INC=10000
*HEAT TRANSFER, DELTMX=2.
1.2, 600., 1.E-4, 60.
** thermal items (04) **
*NODE FILE, TIME POINTS=TOUT
NT
*EL FILE, TIME POINTS=TOUT
HFL
*NODE PRINT, NSET=NHOT, TIME POINTS=TOUT
NT
*END STEP
```

- `*HEAT TRANSFER` without `STEADY STATE` is transient; `DELTMX` caps the temperature change per
  increment and drives automatic stepping (manual §7.73). The data line is initial increment,
  period, minimum, maximum. Loadpath sets `DELTMX` to 1 % of the expected span (largest fixed or
  ambient temperature minus the initial one, at least 0.5 K), the maximum increment to
  duration/10.
- `*TIME POINTS` (manual §7.135) saves 20 instants, spaced geometrically (heating is fastest at
  the start). `history` comes from a `*NODE PRINT` of `NT` every increment for a sample set
  `NHOT` of about 200 nodes (surface nodes near heat inputs and the nodes farthest from any heat
  path), which is cheap; the deck above shows it on the saved times only for brevity.
- **Cool-down.** With `heatOffAt`, two steps: the first to `heatOffAt` with the heat inputs, the
  second to the end with `*DFLUX, OP=NEW` / `*CFLUX, OP=NEW` removing them (convection and
  radiation stay).
- **Steady comparison.** The pipeline also runs 05's steady solve (cheap) with the same items to
  get `settled`; skipped when nothing removes heat.
- **Time-step check.** The pipeline re-runs with `DELTMX` halved when the study has a criterion,
  and compares the peak; on request otherwise (it doubles the solve time).
- Readers: `.frd` blocks per saved time (the header carries the step time), `.dat` NT per
  increment.

## 7. Results, plots, verdict and trust checks

**Verdict.**

| Outcome   | Headline                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------------- |
| holds     | "Holds: the hottest point reaches 52 °C by 10 min, under the 60 °C limit. It would settle at 58 °C." |
| fails     | "Fails: reaches 60 °C after 6 min 40 s at the clamp screw, and 71 °C by 10 min."                     |
| unchecked | "The hottest point reaches 71 °C by 10 min." with the limit placeholder                              |
| refused   | the energy balance or time-step check failed                                                         |

When the run holds but `settled.max` exceeds the limit, the verdict stays holds with the note
"It would pass 60 °C if run longer: it settles at 84 °C."

**Trust checks.**

| Check         | Rule                                                                                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `heatBalance` | Over the run: energy in − energy out = energy stored, where stored = ∫ρc(T(t_end) − T₀) dV over the mesh (quadratic-tet quadrature), in and out integrated over the saved increments from the boundary items (as 05). ≤ 1 % pass, ≤ 3 % warn, else fail. Looser than steady because the boundary integrals are sampled in time. |
| `timeStep`    | Peak with `DELTMX` halved differs by ≤ 1 % of the rise pass, ≤ 3 % warn, else fail ("Not trusted: the result depends on the time step").                                                                                                                                                                                        |
| `solver`      | ccx's own increment cut-backs below the minimum increment fail as `SolverFailed` with the plain "could not keep the temperature change per step small enough" sentence.                                                                                                                                                         |
| `mesh`        | As static.                                                                                                                                                                                                                                                                                                                      |

A first-step undershoot (temperatures briefly below the initial value near a suddenly heated face,
a known artefact of consistent-capacity elements with too small a time step relative to the mesh,
see Rank, Katz and Werner, "On the importance of the discrete maximum principle in transient
analysis using finite element methods", _Int. J. Numer. Methods Eng._ 19 (1983) 1771–1782;
to be checked against the paper) is reported as a note when it exceeds
1 % of the rise, not hidden.

**Plots.** `temperature` at a chosen time (default: the time of the peak, else the end); the
legend's range is fixed over the whole run so frames compare. `heatFlux` likewise. A history chart
(max and min against time, the limit as a dashed line, the 63 % time marked) under the verdict card.

**Metric** `tmax` (peak over the run), `tfirst` (seconds to first exceed the limit, null if never).

## 8. UI

- Study settings: "Start at" temperature, "Run for" duration, optional "Heat off after".
- A time slider in the results toolbar (saved times as ticks, play button for an animation),
  mapped to `view.set {time}`; the readout "6 min 40 s" in mono.
- History chart: one small line chart (dataviz rules: two series, direct labels "hottest",
  "coldest", no legend box), clicking a time moves the slider.

## 9. Verification

| Case                       | Model                                                                                                         | Reference                                                                                                    | Tolerance                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `lumped-cooling`           | 5 mm aluminium cube, 200 °C start, h = 25 W/(m²·K) to 20 °C on all faces (Biot ≈ 0.0002)                      | T(t) = T∞ + (T₀ − T∞) e^(−t hA/(ρcV)), Incropera §5.2                                                        | 2 % of span at t = τ and 3τ                |
| `semi-infinite-step`       | 200 mm long bar, one end stepped to 100 °C, other faces insulated, read at 10 mm before the far end sees heat | T = Ts + (Ti − Ts) erf(x / 2√(κt)), Carslaw and Jaeger, _Conduction of Heat in Solids_, 2nd ed. (1959), §2.4 | 2 % of span                                |
| `slab-step-series`         | 20 mm slab, both faces stepped to 100 °C, start 20 °C                                                         | Fourier series solution for a plane wall, Carslaw and Jaeger §3.3; first 20 terms                            | 2 % of span at the centre at Fo = 0.1, 0.5 |
| `nafems-t3` (if licensing) | NAFEMS T3, 1D transient with sinusoidal end temperature                                                       | NAFEMS _Standard Benchmarks_ (1990), 36.6 °C at x = 0.08 m, t = 32 s                                         | 2 % of span                                |

The sinusoidal end of T3 needs an amplitude on a fixed temperature, which this spec does not
offer as a user feature; the case writes it through the benchmark harness's deck hook, or waits
(open question 1). Benchmark field kind `temperature` gains an optional `time`.

## 10. Tests at module boundaries

- `packages/solver-calculix/test/heat-transient.test.ts`: deck with and without cool-down; time
  points geometric; reader picks the right block for a requested time.
- `apps/server/test/transient-thermal.test.ts` (real ccx): lumped cube within 2 %; energy balance
  ≤ 1 %; `firstExceeds` interpolated between increments; a run with no heat path has no `settled`.
- `results.render {time}` on a static study is `InvalidCommand`; past the end names the duration.
- Agent parity: the time slider and play map to `view.set {time}`.
- `--assert "tfirst>=600"` in CLI.

## 11. Files touched and owned

Owns: `contracts/src/analysis/transient-thermal.ts`, `results/transient-thermal.ts`,
`study/src/analysis/transient-thermal.ts`, the transient branch of `steps/heat.ts` (after 05 lands;
same file, so sequential with 05), `readers/heat-transient.ts`,
`apps/server/src/pipeline/kinds/transient-thermal.ts`, report and text sections, the time slider
and history chart components. The `time` key on results commands (`commands/results.ts`,
`view.ts`), shared with nothing else in this folder.

## 12. Dependencies and effort

Depends on 00 (`time` dimension, type stub), 01 (specific heat), 04, 05 (heat step file and
`heat-balance.ts`). **Effort: M.**

## 13. Open questions

1. Time-varying boundaries (a duty cycle, a sinusoidal temperature) through `*AMPLITUDE`: in the
   first release or later? They would make `thermal.add` items carry a profile.
2. Thermal stress at the worst instant of a transient (07, open question 2).
3. Is 30 days the right cap for `duration`? Longer runs are fine for ccx; the cap only stops typos.
