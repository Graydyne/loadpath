# Study types: implementation specs

Specs for the study types after Static, built on the wave 0 abstraction (one table per layer
keyed by `AnalysisType`; `packages/study/src/analysis-kinds.ts`, `apps/server/src/pipeline/kinds.ts`,
`packages/solver-calculix/src/steps.ts`, guarded by `test/no-kind-switch.test.ts`). Each spec
has the same 13 sections. Read [PARITY](../../PARITY.md) §4 for the "modern route" rules, and
[RESULTS-METHOD](../../RESULTS-METHOD.md) for the trust checks they extend.

Solver facts are from the CalculiX 2.24 manual (Dhondt, _CalculiX CrunchiX User's Manual_,
version 2.24); section numbers are cited in each spec as "manual §x". Book and paper citations
marked "to be checked" must be confirmed against the source before a benchmark ships.

| Spec                                                                          | PARITY         | What it adds                                                                                                             | Effort |
| ----------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| [00 Foundations](00-foundations.md)                                           | –              | Two type stubs (transient thermal, fatigue), new criteria, `thermal` item kind, check ids, units, benchmark metric kinds | S      |
| [01 Material properties for heat and fatigue](01-material-thermal-fatigue.md) | MA-5, MA-6     | Custom conductivity, expansion, specific heat, S-N points; `MATERIAL_NEEDS` table; deck cards                            | S      |
| [02 Frequency](02-frequency.md)                                               | ST-2           | Modes judged against an excitation, rigid-mode accounting, mass participation, convergence                               | M      |
| [03 Linear buckling](03-buckling.md)                                          | ST-3           | Held vs scaled loads, published knockdowns, yield-first comparison, local-mode check                                     | M      |
| [04 Thermal boundaries](04-thermal-boundaries.md)                             | LD-12          | `thermal.add`: temperature, convection (h from correlations), flux, power, radiation; `NoHeatPath`                       | M      |
| [05 Steady thermal](05-steady-thermal.md)                                     | ST-4           | Heat solve, heat budget and balance check, sensitivity to h, temperature verdict                                         | M      |
| [06 Uniform temperature load](06-temperature-load.md)                         | LD-11          | `load.add {kind: "temperature"}` in static; how much stress the supports cause                                           | S      |
| [07 Thermal stress](07-thermal-stress.md)                                     | ST-6           | Heat then static on one mesh with read-back check                                                                        | M      |
| [08 Transient thermal](08-transient-thermal.md)                               | ST-5           | Heating over time, first time over the limit, settled value, time-step check                                             | M      |
| [09 Fatigue](09-fatigue.md)                                                   | ST-7           | Stress-life with the curve's own mean-stress model, Marin factors, notch relief, stress factor to target                 | L      |
| [10 One run, several answers](10-companion-results.md)                        | (ST-2/3 extra) | Prestressed frequency; static with first frequency and buckling factor from the same run                                 | S      |

Total: four S, six M, one L.

## Shared decisions

- **Every type is a table row, never a branch.** Each spec adds one line to each per-type table
  and its own files under `analysis/<type>.ts`, `results/<type>.ts`, `steps/<step>.ts`,
  `pipeline/kinds/<type>.ts`, `report/sections/<type>.ts`, `text/summary/<type>.ts`. The guard
  `test/no-kind-switch.test.ts` stays as it is; 09 adds `CurveUse` to its TABLES list.
- **Separate types, not settings.** Transient thermal and fatigue are their own `AnalysisType`s
  (00), because their summaries, verdicts and checks differ (open question 1 in 00).
- **Units at the boundary.** Every temperature, duration, frequency, film coefficient and cycle
  count is parsed by a `quantitySchema` into the internal unit; decks write internal values only.
  Temperature tolerances are on the span, never on °C.
- **Trust before numbers.** Each type has a balance check computed by Loadpath from the field,
  not read from the solver's own claim: equilibrium (static, buckling), heat balance (thermal),
  energy balance (transient), rigid-mode count (frequency).
- **CalculiX gaps named, never hidden.** No damping (no resonance amplitudes), no temperature
  dependent h without a user subroutine (Picard iteration instead), no thermal load in a buckling
  step, no cavity radiation offered, no low-cycle fatigue: each spec says so in section 2 and in
  a verdict note.

## Interfaces with the other spec folders

| Id  | Interface                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Other side                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| I1  | **`ITEM_KINDS` and `ANALYSIS_KIND.items`.** This folder adds `thermal`; assemblies adds `contact` and `connector`; loads adds `shell` and `beam`. Whoever lands the loads refactor (`00-prep-kind-registries`) adds every kind specified by then in one commit, with `ItemIdSchema`'s pattern. This folder owns `analysis-kinds.ts`, so it writes the `items` rows for the others' kinds as they specify them (assemblies `00-foundation`: static `used`/`used`; modal and buckling `asBonded`/`used`; thermal `asBonded`/`ignored`; thermal stress `used`/`used`). The two new types take: transient thermal as thermal, fatigue as static. | `assemblies/00-foundation.md`, `loads-elements-results/00-prep-kind-registries.md`   |
| I2  | **Material per body.** 01 adds properties to `CustomMaterialSchema`; assemblies 01 adds `target` to `material.assign` and the solver's per-body `SolverMaterial` table (with `expansion`, conductivity). 01, 05, 07, 08 read that table; they never write their own. Multi-material thermal stress (the bimetal case in 07) waits for it.                                                                                                                                                                                                                                                                                                    | `assemblies/01-bodies-and-materials.md`                                              |
| I3  | **Study file version.** Assemblies 01 claims v4; loads 10 (idealisation) joins it. The `thermal` item and the new types join the same v4 if it has not shipped in a release, else v5 (00 §4).                                                                                                                                                                                                                                                                                                                                                                                                                                                | `assemblies/01-bodies-and-materials.md`, `loads-elements-results/10-idealisation.md` |
| I4  | **Load kinds.** The loads refactor splits `commands/load.ts` into `commands/loads/<kind>.ts` and reserves `"temperature"` in `LOAD_KINDS` for 06. The `mass` kind (loads 05, LD-9) writes `MASS` elements that 02 reads in the frequency step; the `cantilever-tip-mass` case is 02's.                                                                                                                                                                                                                                                                                                                                                       | `loads-elements-results/00-prep-kind-registries.md`, `05-remote-mass.md`             |
| I5  | **Fixtures in chosen directions (FX-5).** True pinned ends for `euler-buckling`, `plate-buckling-ss`, `tensioned-beam-mode`, and the sliding end of `euler-fixed-fixed` need FX-5. Until then `euler-buckling` uses the exact fixed-free half-column equivalent (03 §9).                                                                                                                                                                                                                                                                                                                                                                     | `loads-elements-results/06-per-direction-fixtures.md`                                |
| I6  | **Load cases (LC-1).** Fatigue damage summed over several load states (09 §4, reserved `blocks` key) waits for load cases.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | loads-elements-results (results and load cases specs, not yet written)               |
| I7  | **Results commands and the MCP budget.** The loads refactor splits `contracts/src/commands/results.ts` into `results/render.ts`, `list.ts` and others. 02, 03 and 08 add `mode` and `time` keys there; the trims below are done in 00 on the split files. Shell and beam results (loads 11–14) add render fields too, which T1 below makes free for every folder.                                                                                                                                                                                                                                                                            | `loads-elements-results/00-prep-kind-registries.md` §3.5, §3.6                       |
| I8  | **Contact and heat.** Bonded bodies conduct perfectly in heat steps (shared nodes or ties). Contact conductance (`*GAP CONDUCTANCE`) and thermal shrink fits belong to assemblies 05 and 06.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `assemblies/05-contact.md`, `06-shrink-fit.md`                                       |

## Tool budget

`packages/mcp/test/agent-interface.test.ts`, measured 2026-12-07: total 29,625 of 30,000;
`study_apply` 3,472 of 3,600; `results_render` 2,452 of 2,500; `view_set` 2,045 of 2,500;
`results_probe` 1,094 of 5,200; `results_list` 1,542 of 2,500. The rule is "trim, never raise".
The loads folder's refactor trims `study_apply` to about 3,160 and keeps one example per
command; assemblies spends part of that on two commands. This folder:

| Change                                                                                                                                                                                                                                                                     | Tool(s)                                                       | Characters (estimate) |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------- |
| `thermal.add` in the setup enum plus its first example (04)                                                                                                                                                                                                                | `study_apply`                                                 | +130                  |
| New load kind `temperature` (06)                                                                                                                                                                                                                                           | none (one example per command)                                | 0                     |
| `mode` key (02, 03)                                                                                                                                                                                                                                                        | `results_render`, `results_probe`, `view_set`                 | +3 × 50               |
| `time` key (08)                                                                                                                                                                                                                                                            | `results_render`, `results_probe`, `results_list`, `view_set` | +4 × 40               |
| Six new render fields (00)                                                                                                                                                                                                                                                 | `results_render`, `view_set`                                  | +2 × 80               |
| **T1** (00): the `field` and `plot` enums in the MCP JSON Schema become a string described as "a field from `results_summary`'s `fields`"; the session still decodes strictly against `ANALYSIS_FIELDS` for the study's type and its `InvalidCommand` lists the valid ones | `results_render`, `view_set`, `results_list`                  | about −2 × 200, −150  |
| **T2** (00): `mode` and `time` share one sentence in `RENDER_WORDS` ("mode: 1 = lowest; time: a saved instant, e.g. \"5 min\"")                                                                                                                                            | same tools                                                    | about −100            |

Net about −90 on the total; `results_render` must end ≤ 2,500 (T1 is what makes that possible).
T1 is the root-cause fix: field names are per type, so a fixed enum both overspends the budget and
lies (it offers fields a study type does not have). The 00 commit records measured before and
after numbers in the test's comment, as earlier trims did, and no spec in this folder may raise a
cap.

## Build order

1. **00 Foundations** (blocks everything here; coordinate I1 and I3 with the other folders).
2. **01 Material properties**, **06 Temperature load** (after the loads refactor), **02
   Frequency**, **04 Thermal boundaries** in parallel.
3. **03 Buckling** (after 02 for the shared `mode` key and shape plot), **05 Steady thermal**
   (after 01 and 04).
4. **07 Thermal stress** (after 05 and 06), **08 Transient thermal** (after 05), **09 Fatigue**
   (after 01; independent of the thermal chain).
5. **10 One run, several answers** (after 02 and 03).

The two pending benchmarks flip with their specs: `cantilever-natural-frequency` with 02,
`euler-buckling` with 03.

## Parallel lanes

Each lane is a separate git worktree. Lanes in the same row can run at the same time without
editing the same files, apart from the one-line rows in the shared per-type tables
(`ANALYSIS_KIND`, `PIPELINES`, `STEPS`, `SUMMARY_SCHEMAS`, `SUMMARY_TEXT`, `REPORT_SECTIONS`,
web `analysis-kinds.ts`, `fields.ts`): each lane edits only its own type's line, so a rebase
conflict there is one line and mechanical.

| Phase | Lane A: vibration and stability   | Lane B: heat                                                      | Lane C: materials and fatigue | Lane D: static extras                      |
| ----- | --------------------------------- | ----------------------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| 0     | 00 Foundations (one agent, alone) | –                                                                 | –                             | –                                          |
| 1     | 02 Frequency                      | 04 Thermal boundaries                                             | 01 Material properties        | 06 Temperature load (after loads refactor) |
| 2     | 03 Buckling                       | 05 Steady thermal (needs 01 merged)                               | 09 Fatigue                    | –                                          |
| 3     | 10 One run, several answers       | 08 Transient thermal, then 07 Thermal stress (07 needs 06 merged) | –                             | –                                          |

Files each lane owns exclusively (beyond its table lines):

- **A:** `steps/frequency.ts`, `steps/buckle.ts`, `readers/frequency.ts`, `readers/buckle.ts`,
  the `mode` key in `results/render.ts` and `view.ts`, oscillating animation in `plotModel`,
  `study/src/analysis/{modal,buckling,buckling-class}.ts`.
- **B:** `commands/thermal.ts`, `study/src/{thermal-kinds,convection}.ts`,
  `solver-calculix/src/{thermal-loads,steps/heat}.ts`, `pipeline/heat-balance.ts`, the `time` key,
  thermal panels and glyphs. 07 and 08 both edit `steps/heat.ts` and `pipeline/kinds/`, so they
  run one after the other inside the lane.
- **C:** `commands/material.ts` custom keys (rebase on assemblies 01's `target`, I2),
  `material-fatigue.ts`, `study/src/material-needs.ts`, `study/src/fatigue/`, material deck cards
  in `deck.ts` (in the material block only).
- **D:** `commands/loads/temperature.ts`, the temperature cards in `deck.ts` (initial conditions,
  after the material block) and `writeStaticBlock`, `pipeline/thermal-share.ts`.

Known touch points between lanes: `deck.ts` (C writes material cards, D writes initial conditions
and the temperature step; separate functions, merged one after the other), `SolveRequest` in
`solver-calculix/src/types.ts` (D adds `temperature`; B's 07 reuses it), `checks.ts` (B adds
`NoHeatPath`, C adds the material problems: separate functions in one file).

## Open questions for the founder

Collected from the specs; each spec's section 13 has the detail.

1. **Transient thermal and fatigue as their own study types** rather than settings (00).
2. **One file version** for bodies, idealisation and thermal items in one release (00, I3).
3. **Temperature-dependent properties** deferred; room-temperature values with a note acceptable
   for the first thermal release (01)?
4. **Custom S-N curves must cite a source**, or allow "unknown" with a louder note (01)?
5. **Excitation margin default √2**, or no default (02)? Is Frequency a Must?
6. **Frequency convergence re-solve** on by default (doubles time) or only with a criterion (02)?
7. **Auto knockdown on by default** for buckling, changing the headline number from what other
   tools print (03)? Judge the target on min(buckling, yield) or keep them separate (03)?
8. **Emissivity presets** from textbook tables (Incropera) acceptable as a source (04)? Are fans
   and liquid cooling needed in the first release (04)?
9. **h sensitivity re-solve** always on when h comes from a correlation (05)? Default temperature
   limits from the material (05)?
10. **Reference temperature 20 °C** by default for temperature loads (06)? Should "the supports
    cause most of the stress" ever change the verdict (06)?
11. **Prescribed temperature fields** (`LINTEMP`) for NAFEMS LE11; thermal stress at the worst
    instant of a transient (07, 08)?
12. **Time-varying thermal loads** via amplitudes in the first release (08)?
13. **Fatigue before load cases** (one load state on and off) (09)? Size factor kept at 1? Welds
    refused or out of scope? Default reliability 50 % or 90 %?
14. **Companion results** on a static study, or only a prestressed frequency study (10)?
15. **NAFEMS benchmarks** (FV52, T3, T4, LE11): licensing for publishing the cases and their
    reference values in an open-source repository.
