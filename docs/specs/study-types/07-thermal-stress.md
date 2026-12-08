# 07 Thermal stress: the solved temperatures in a static study (ST-6, PRD N1)

Fills the wave 0 `thermalStress` stub: a steady heat solve (05) and then a static solve under
those temperatures, plus the study's mechanical loads, on the same mesh, node for node.

## 1. Goal and user story

- **Maya** checks the heat sink's mounting: the base is clamped at four screws to a cold chassis.
  She switches the study to Thermal stress; supports, loads and thermal items all stay. The
  verdict: "Holds: safety factor 2.6 against a target of 2. Temperatures 31 to 71 °C." Detail:
  "Weakest at the screw boss nearest the power stage." Note: "71 % of the stress there comes from
  the temperature differences; the screws hold the base flat while it bows."
- **Agent:** `study.set {"analysis": {"type": "thermalStress", "referenceTemperature": "20 °C"},
"targetSafetyFactor": 2, "maxTemperature": "85 °C"}`, runs, reads both the thermal and static
  parts of the summary and renders `temperature` and `vonMises`.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                                                               | Loadpath instead...                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build a thermal study, run it, then build a static study, link "temperature from thermal study" by name and time step, and keep the meshes in step by hand. | Runs both in one study on one mesh; nothing to link. The run says which heat run fed which stress run (the same run id).                                                               |
| Set the zero-strain reference temperature in an options dialog.                                                                                             | Keeps it in the study settings, says it in the intent line ("stress-free at 20 °C") and the verdict detail.                                                                            |
| Read one combined stress with no idea which part is thermal.                                                                                                | Splits the governing stress into its thermal share (as 06) and says which supports cause it.                                                                                           |
| Trust a singularity check that ignores temperature.                                                                                                         | Re-solves heat and stress on the refined mesh for the singularity and convergence checks, since a refined stress mesh needs its own temperatures (interpolating them would add error). |

What CalculiX cannot do and what stands in: one-way coupling only (heat drives stress; stress
does not change heat), which is exact for this linear class. `*COUPLED TEMPERATURE-DISPLACEMENT`
(manual §7.26) exists but is nonlinear and couples through boundary updates; it is not needed
and not used. Temperature-dependent stiffness is not modelled (01).

## 3. Contracts

Settings as wave 0: `referenceTemperature` (default 20 °C) and criteria `targetSafetyFactor`,
`maxDisplacement`, `maxTemperature`. No new commands. `ThermalStressSummary` moves to
`packages/contracts/src/results/thermal-stress.ts`:

```ts
{ ...summaryCommon("thermalStress"),
  static: StaticResults,                 // includes `thermal` from 06 (share, restraining)
  heat: Omit<ThermalSummary, keyof Common<"thermal">>,  // temperature, flux, boundaries, balance
}
```

The wave 0 stub had `temperature` at the top; it moves into `heat` (no file stores summaries, so
no migration). `staticResultsOf` (contracts) already returns `s.static`, so plots, probes,
compare and the stress verdict reuse static code unchanged.

## 4. ANALYSIS_KIND entry and study file

```ts
thermalStress: {
  title: ANALYSIS_TITLE.thermalStress,
  available: true,
  items: { support: "required", load: "used", refine: "used", thermal: "used" },
  outcomes: ["holds", "fails", "yields", "unchecked", "refused"],
  checks: ["heatBalance", ...STRESS_CHECKS],
  defaults: { type: "thermalStress", referenceTemperature: ROOM_TEMPERATURE, criteria: noCriteria("thermalStress") },
},
```

`thermal: "used"`: with no thermal items, a uniform temperature load (06) is the temperature
source, so the study runs static only, and the summary's `heat` is null. With neither, the
problem is `NoThermal` ("Nothing heats the part: add thermal loads or a temperature load, or
switch to Static."). A uniform temperature load together with thermal items is refused
(`InvalidCommand` at `study.check`: "Use either a uniform temperature or thermal loads, not
both."). Pre-solve also needs `NoConductivity` and `NoExpansion` (01), `NoHeatPath` (04).

Study file v4, no new keys.

## 5. Mesher needs

One mesh for both solves, as 05 says: the static mesh doubles as the heat mesh. The singularity
re-solve's refined mesh is used for both steps of the second run.

## 6. Solver deck

Two ccx runs in the server pipeline (`kinds/thermal-stress.ts`): `solve("heat", …)` (05) writes
`heat.frd`; then `solve("static", …)` with a temperature source:

```
*MATERIAL, NAME=M1
*ELASTIC
69000., 0.33
*EXPANSION, ZERO=20.
2.36E-05
*SOLID SECTION, ELSET=EALL, MATERIAL=M1
*INITIAL CONDITIONS, TYPE=TEMPERATURE
NALL, 20.
*STEP
*STATIC, SOLVER=PASTIX
*TEMPERATURE, FILE=heat, BSTEP=1
*CLOAD
...
*NODE FILE
U, NT
*EL FILE
S, NOE
*END STEP
```

- `*TEMPERATURE, FILE=` reads the heat run's `.frd` (manual §7.131: file values take precedence;
  `BSTEP` selects the step). Node numbers must match: the same `mesh.bin` is written into both
  decks, and the static run writes `NT` back so the reader checks the temperatures it used equal
  the heat run's at every node (max difference 1e-6 K, else `ResultsUnreadable`).
- `SolveRequest` gains `temperature: { reference: number; source: { file: string } | { uniform: number } } | null`
  (one adapter type shared with 06), so `writeStaticBlock` writes either card.
- The thermal share uses 06's two-step form (temperature-only step first).
- The singularity re-solve calls heat then static on the refined mesh; the heat run is cheap next
  to the static one.

## 7. Results, plots, verdict and trust checks

**Verdict:** static's (`yields`, `fails`, `holds`, …) with `maxTemperature` judged as in 05 and
named in the same headline when it fails: "Fails: the hottest point is 93 °C against an 85 °C
limit, and safety factor 1.7 against a target of 2." `detail` adds "Temperatures 31 to 71 °C,
stress-free at 20 °C." Notes from 06's share and restraining supports.

**Checks:** `heatBalance` from the heat run, then static's six. A failed heat balance refuses
the whole run (no stress without trusted temperatures, principle 1).

**Plots:** every static field plus `temperature` and `heatFlux`. The temperature plot of a thermal
stress run can be drawn deformed (the part's thermal growth is the point).

**Report:** the thermal section (05) then the static section, one verdict.

**Metrics:** `sf`, `disp`, `vm`, `tmax` (wave 0).

## 8. UI

Same tree as static with the Thermal Loads folder added and a Results folder listing
Temperature, Heat flux, then the stress plots. Verdict card: static's, with "31–71 °C" in the
mono row. Criteria panel: reference temperature field under the targets.

## 9. Verification

| Case                         | Model                                                                                                                     | Reference                                                                                                                                                                                                               | Tolerance |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `bar-gradient-free`          | Bar 200 × 10 × 10 mm, ends at 120 °C and 20 °C (linear axial gradient), held statically determinately by sliding supports | Zero stress (a linear field in a free body is compatible); end growth ∫αΔT dx (Timoshenko and Goodier, ch. 13)                                                                                                          | 2 %       |
| `bar-gradient-restrained`    | Same, both ends axially restrained (sliding)                                                                              | σx = −Eα(T_mean − T_ref), uniform away from the ends                                                                                                                                                                    | 5 %       |
| `cylinder-radial-gradient`   | `lame-cylinder` geometry, inner face 100 °C, outer 20 °C, ends free (sliding on one end for rigid motion only)            | Hoop stress at the inner and outer faces for the logarithmic temperature field in a long hollow cylinder, Timoshenko and Goodier, _Theory of Elasticity_, 3rd ed., §151 (section number to be checked against the book) | 5 %       |
| `plate-through-gradient`     | Plate 200 × 200 × 10 mm, faces at 60 °C and 20 °C, edges clamped                                                          | σ = ±EαΔT/(2(1−ν)) at the faces of a fully restrained plate with a linear through-thickness gradient (Timoshenko and Goodier, ch. 13; Boley and Weiner, _Theory of Thermal Stresses_, 1960)                             | 5 %       |
| `nafems-le11` (if licensing) | NAFEMS LE11, solid cylinder/taper/sphere under a linear temperature field                                                 | NAFEMS _Standard Benchmarks_ (1990), σzz at A                                                                                                                                                                           | 5 %       |

LE11 prescribes the temperature as a function, not from boundaries: it needs a temperature field
source `{ field: "x+y+z" style expression }`, which this spec does not offer; it runs only when
06 grows a "linear temperature" form (`*TEMPERATURE, LINTEMP`, manual §7.131), listed as an open
question.

## 10. Tests at module boundaries

- `apps/server/test/thermal-stress.test.ts` (real ccx): the read-back check (NT equals the heat
  run's); the free gradient bar has zero stress; switching Static ↔ Thermal stress keeps every item.
- `run-check-agree.test.ts`: `NoThermal`, uniform-and-items refusal, `NoExpansion`.
- A failed heat balance refuses the stress run (`heatBalance` fail → status refused, no peaks).
- Singularity re-solve on a thermal stress study re-runs heat on the refined mesh (a spy on
  `solve("heat")` counts two calls).
- Gallery: VerdictCard for thermal stress (holds, fails on temperature, yields).

## 11. Files touched and owned

Owns: `packages/contracts/src/results/thermal-stress.ts`,
`packages/study/src/analysis/thermal-stress.ts`, `apps/server/src/pipeline/kinds/thermal-stress.ts`,
`packages/report/src/sections/thermal-stress.ts`, `packages/text/src/summary/thermal-stress.ts`,
the cases. One line in each per-type table. The `temperature` source on `SolveRequest`
(`solver-calculix/src/types.ts`) is shared with 06: whichever lands first adds it.

## 12. Dependencies and effort

Depends on 05 (heat step and items) and 06 (temperature cards, thermal share). For several bodies
with different materials, depends on the material-per-body table (assemblies specs, MA-2):
`*EXPANSION` is per material, and the bimetal case (two bonded bodies, α mismatch; Timoshenko,
"Analysis of bi-metal thermostats", _J. Opt. Soc. Am._ 11 (1925) 233–255) is added when it lands.
**Effort: M.**

## 13. Open questions

1. LE11 and similar cases need a prescribed temperature field (`LINTEMP` or an expression). Worth
   a small "temperature field" load form?
2. Thermal stress from a transient run (the worst instant, often during warm-up) is not in this
   spec. 08 could feed the time of the largest gradient into this pipeline; is that wanted for the
   first release?
