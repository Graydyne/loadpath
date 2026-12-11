# Parity with SolidWorks Simulation: the build plan

Loadpath aims to cover what SolidWorks Simulation does, done the Loadpath way (agent-first, never
silently wrong, verified against cited answers). This file is the plan implementation agents build
from. It has five parts:

1. **The feature matrix**: every capability, its edition tier, where Loadpath stands, the PRD row,
   the CalculiX keywords and Gmsh work it needs, a verification source and an effort.
2. **What keeps users on the commercial tool**: the switching blockers beyond study types, ranked,
   with the smallest credible answer to each.
3. **Decisions the PRD has to make**: contact (now in), the remaining non-goals, and features the
   PRD does not list yet.
4. **The study-type abstraction (wave 0)**: the one change every other wave depends on.
5. **Build waves**: who builds what, in which files, proven by which tests, benchmarks, gallery
   states, commands and demo clips.

Product intent stays in [PRD.md](PRD.md) and the package contract in
[ARCHITECTURE.md](ARCHITECTURE.md). When this plan and the architecture disagree, the wave that
lands the change updates `ARCHITECTURE.md` in the same commit.

## Rules this plan follows

- **Clean room** ([CLEAN-ROOM.md](CLEAN-ROOM.md)). Every row comes from public material: the
  vendor's product pages, the public help site, reseller comparison sheets, training-course
  outlines and blog posts. Nothing is quoted at length; nothing behind a login was read; no
  screenshot is in the repo. Verification answers come from textbooks and NAFEMS, never from vendor
  results. Product text uses our own words: "Load cases", not the vendor's manager name; "Load path
  plot", not the vendor's name for its load-carrying plot. Plot names such as
  `Stress1 (-vonMises-)` stay the one documented exception and live only in
  `packages/viewport/src/fields.ts`. Each new plot name in this plan must be confirmed from a public
  source before it is added there.
- **CalculiX keywords are checked, not guessed.** The manual PDF is not in `.tools`, so every
  keyword and parameter below was checked against the CalculiX 2.24 source that
  `scripts/build-ccx-pastix.sh` unpacks: the keyword dispatcher
  (`.tools/ccx-pastix-build/work/CalculiX/ccx_2.24/src/calinput.f`) and each keyword's reader
  (`frequencys.f`, `buckles.f`, `heattransfers.f`, `ties.f`, `couplings.f`, `rigidbodys.f`,
  `springs.f`, `elastics.f`, `temperatures.f`, `dloads.f`, `noelfiles.f`, `sectionprints.f`,
  `refinemeshs.f`, `steadystatedynamicss.f`, `modaldynamics.f`, `submodels.f`,
  `cyclicsymmetrymodels.f`, `beamsections.f`, `shellsections.f`). Implementers still read the
  matching section of the [CalculiX 2.24 manual](https://www.dhondt.de/ccx_2.24.pdf) before writing
  a deck. Two findings matter for planning: CalculiX 2.24 has **no power spectral density or
  response spectrum keyword**, and its `*DESIGN VARIABLES` accepts only `TYPE=COORDINATE` (shape
  optimisation), **not element densities**. Random vibration, response spectrum and topology are
  therefore Loadpath code on top of CalculiX results.
- **Verification sources** must be checked against the book itself before a case is published
  (editions and page numbers differ). NAFEMS cases stay subject to the PRD's open licensing question.
- **Effort**: S is up to two agent-days, M up to a week, L more than a week.
- **Tiers** come from a reseller's published edition matrix
  ([Hawk Ridge Systems product matrix, 2023](https://acquisti.iaps.inaf.it/docs/Solidworks-Simulation-Product-Matrix-638424054369880480.pdf))
  and the public help. A tier marked `*` is our reading: the matrix has no row for it, and the help
  page says which study types it works in, so it is the lowest tier with that study type.

## 1. The feature matrix

Status is **has**, **partial** or **missing** in today's code. PRD is the requirement it serves:
M, H or N rows, "ext" when it extends a Must's scope, **non-goal**, or **unlisted** (the PRD does
not mention it; see section 3).

### Study types

| #     | Capability                                                   | Tier | Loadpath today                                                                                                                                                                                                                                                                                                                                                                          | PRD                                                      | CalculiX 2.24                                                                                                                                                                                               | Gmsh                                                     | Verification                                                                                                                                                                                                                 | Effort |
| ----- | ------------------------------------------------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ST-1  | Linear static, single part                                   | Std  | **has**: `packages/solver-calculix/src/deck.ts`, `apps/server/src/pipeline/run.ts`; verified by the cases in `benchmarks/REPORT.md`                                                                                                                                                                                                                                                     | M2                                                       | `*STATIC`, C3D10                                                                                                                                                                                            | Second-order tets (`mesh_step.py`)                       | The current suite                                                                                                                                                                                                            | –      |
| ST-2  | Frequency (natural frequencies and mode shapes)              | Pro  | **has**: `apps/server/src/pipeline/modal.ts`; rigid modes of a free part counted and skipped; case `cantilever-natural-frequency` passes; excitation criterion and mode-shape plots not yet                                                                                                                                                                                             | H3                                                       | `*FREQUENCY, STORAGE=YES` (modes, lower and upper bound); `.dat` EIGENVALUE OUTPUT, PARTICIPATION FACTORS and EFFECTIVE MODAL MASS (`effectivemodalmass.f`); one `DISP` block per mode in `.frd`            | Same mesh as static                                      | Blevins, _Formulas for Natural Frequency and Mode Shape_ (cantilever, free-free beam); NAFEMS FV52 (thick plate)                                                                                                             | M      |
| ST-3  | Linear buckling                                              | Pro  | **has**: `apps/server/src/pipeline/buckling.ts`; factors, reversed loads, critical loads, yield-first note; case `euler-buckling` passes; knockdown, held loads and mode-shape plots not yet                                                                                                                                                                                            | H4                                                       | `*BUCKLE` (number of factors) with the reference load in the same step; `.dat` BUCKLING FACTOR OUTPUT (`writebv.f`)                                                                                         | Same mesh                                                | Timoshenko and Gere, _Theory of Elastic Stability_ (Euler column, end conditions; plate under uniaxial compression)                                                                                                          | M      |
| ST-4  | Steady-state thermal                                         | Pro  | **has**: `apps/server/src/pipeline/thermal.ts`; heat balance from the field, convergence on a mesh refined at the hottest point, `NoHeatPath` before the run; cases `plane-wall-conduction`, `cylinder-wall-conduction`, `fin-convection`; film coefficient from the air (correlations) not yet                                                                                         | N1                                                       | `*HEAT TRANSFER, STEADY STATE`; `*CONDUCTIVITY`; `*BOUNDARY` on dof 11; `*CFLUX`, `*DFLUX` (S, BF), `*FILM`, `*RADIATE`; outputs NT, HFL, RFL; `*PHYSICAL CONSTANTS, ABSOLUTE ZERO=` for radiation          | Same tets; ccx uses them as heat elements in a heat step | Incropera, _Fundamentals of Heat and Mass Transfer_ (plane wall, cylinder, fin with convection)                                                                                                                              | M      |
| ST-5  | Transient thermal                                            | Pro  | **has**: `apps/server/src/pipeline/transient-thermal.ts`; energy balance over the run, time-step check (halved increments), steady state it heads for, time profiles on heat loads; cases `lumped-cooling`, `semi-infinite-step`; time slider not yet                                                                                                                                   | unlisted (N1 is steady)                                  | `*HEAT TRANSFER` without `STEADY STATE`, `*SPECIFIC HEAT`, `*AMPLITUDE`                                                                                                                                     | Same                                                     | Incropera (lumped body; semi-infinite solid)                                                                                                                                                                                 | M      |
| ST-6  | Thermal stress (temperatures into a static study)            | Pro  | **has**: `apps/server/src/pipeline/thermal-stress.ts`; heat solved on every stress mesh (singularity re-solve included); case `cylinder-radial-gradient`; NAFEMS LE11 needs a prescribed temperature field (not offered)                                                                                                                                                                | N1                                                       | Second run: `*TEMPERATURE, FILE=<thermal>.frd`, `*EXPANSION`, `*INITIAL CONDITIONS, TYPE=TEMPERATURE` (reference temperature); `*COUPLED TEMPERATURE-DISPLACEMENT` exists but is not needed for linear work | Same mesh for both runs (node ids must match)            | Timoshenko and Goodier, _Theory of Elasticity_, thermal stress chapter (bar with fixed ends, thick cylinder with radial gradient); NAFEMS LE11                                                                               | M      |
| ST-7  | Fatigue (stress-life, constant amplitude)                    | Std  | **has**: `apps/server/src/pipeline/fatigue.ts`, `packages/study/src/fatigue/`; reversed, from-zero or ratio cycles and block spectra by Miner's rule, Marin factors, Goodman, Gerber or Soderberg, damage plot; 4 cases pass; load cases, notch sensitivity and welds not yet                                                                                                           | N5                                                       | None: post-processing of static or load-case stresses. (`*HCF` in 2.24 belongs to crack propagation, not S-N fatigue.)                                                                                      | –                                                        | Budynas and Nisbett, _Shigley's Mechanical Engineering Design_ (Basquin, Goodman, Miner)                                                                                                                                     | M      |
| ST-8  | Design study: parameter sweep                                | Pro  | **partial**: `study.sweep` varies one item field (`packages/session-core/src/analysis.ts` `sweepStudy`); SolidCraft parameters are refused                                                                                                                                                                                                                                              | H2                                                       | None (repeated solves)                                                                                                                                                                                      | Re-mesh per variant                                      | Self-consistency: each row equals a single run                                                                                                                                                                               | M      |
| ST-9  | Design study: optimisation (goals, constraints)              | Pro  | **partial**: a study goal (`study.goal`, `packages/contracts/src/goal.ts`) ranks each version of the part an agent or person exports (`packages/session-core/src/candidates.ts`, `candidates.json`); constraints are the study's criteria; no automatic optimiser varies the CAD                                                                                                        | H2 ext                                                   | None                                                                                                                                                                                                        | Re-mesh per variant                                      | Closed-form optimum of a sized cantilever (minimum mass at a stress limit, Timoshenko and Gere)                                                                                                                              | M      |
| ST-10 | Topology optimisation                                        | Pro  | **missing**                                                                                                                                                                                                                                                                                                                                                                             | N4                                                       | No density design variables; a Loadpath SIMP loop writes per-element-set `*MATERIAL` stiffness and reads strain energy (`*EL FILE` ENER)                                                                    | Fixed mesh; preserved regions as element sets            | Sigmund, "A 99 line topology optimization code", _Struct. Multidisc. Optim._ 21 (2001) 120–127 (MBB beam: compliance trend, not a value)                                                                                     | L      |
| ST-11 | Drop test                                                    | Pro  | **missing**                                                                                                                                                                                                                                                                                                                                                                             | **non-goal**                                             | `*DYNAMIC` with `*CONTACT PAIR` (see section 3)                                                                                                                                                             | –                                                        | –                                                                                                                                                                                                                            | L      |
| ST-12 | Nonlinear static and dynamic                                 | Prem | **partial**: nonlinear static built (`apps/server/src/pipeline/nonlinear.ts`): plasticity with isotropic hardening on cited true stress-strain curves (library metals carry MIL-HDBK-5J typical curves), `NLGEOM`, an unload step, verdict on plastic strain against a limit of 5% or half the cited elongation; nonlinear dynamic, hyperelastic, creep and kinematic hardening missing | static: H10 (approved 2026-12-10); dynamic: **non-goal** | `*STATIC` with `NLGEOM`, `*PLASTIC`, `*HYPERELASTIC`, `*DYNAMIC` (see section 3)                                                                                                                            | –                                                        | `plastic-bar-tension`, `plastic-bar-library-curve`, `plastic-bar-limit`, `plastic-cylinder-limit`, `elastica-cantilever`, `elastica-linear-flagged` pass; `plastic-cantilever-collapse` a known failure (misses Mp/L by 12%) | L      |
| ST-13 | Modal time history                                           | Prem | **missing**                                                                                                                                                                                                                                                                                                                                                                             | unlisted                                                 | `*FREQUENCY, STORAGE=YES` then `*MODAL DYNAMIC`, `*BASE MOTION`, `*MODAL DAMPING`, `*AMPLITUDE`                                                                                                             | Same                                                     | Rao, _Mechanical Vibrations_ (single-degree-of-freedom step and base-excitation responses)                                                                                                                                   | M      |
| ST-14 | Harmonic (frequency response)                                | Prem | **missing**                                                                                                                                                                                                                                                                                                                                                                             | unlisted                                                 | `*STEADY STATE DYNAMICS` after `*FREQUENCY, STORAGE=YES`                                                                                                                                                    | Same                                                     | Rao (transmissibility of a base-excited oscillator)                                                                                                                                                                          | M      |
| ST-15 | Random vibration (PSD)                                       | Prem | **missing**                                                                                                                                                                                                                                                                                                                                                                             | unlisted                                                 | No PSD keyword: Loadpath combines modal results (participation factors, mode shapes) with the input PSD                                                                                                     | Same                                                     | Miles, _J. Aeronautical Sciences_ 21 (1954) 753–762 (single-mode RMS response)                                                                                                                                               | L      |
| ST-16 | Response spectrum                                            | Prem | **missing**                                                                                                                                                                                                                                                                                                                                                                             | unlisted                                                 | No keyword: SRSS or CQC combination of modal results in Loadpath                                                                                                                                            | Same                                                     | Chopra, _Dynamics of Structures_ (modal combination examples)                                                                                                                                                                | M      |
| ST-17 | Pressure vessel (combine studies, linearise stress)          | Pro  | **missing**                                                                                                                                                                                                                                                                                                                                                                             | unlisted; code checks are a non-goal                     | None: linear combination (same as LC-2) and membrane-plus-bending linearisation along a line, in Loadpath                                                                                                   | –                                                        | Lamé thick cylinder: integrate the closed form through the wall (Timoshenko, _Strength of Materials_ II)                                                                                                                     | M      |
| ST-18 | Submodeling                                                  | Pro  | **missing**                                                                                                                                                                                                                                                                                                                                                                             | unlisted                                                 | `*SUBMODEL, TYPE=NODE, INPUT=<global>.frd` with `*BOUNDARY, SUBMODEL`                                                                                                                                       | Cut sub-region of the STEP (`occ.intersect` with a box)  | Pilkey and Pilkey, _Peterson's Stress Concentration Factors_ (the `plate-hole-kt` geometry)                                                                                                                                  | L      |
| ST-19 | 2D simplification (plane stress, plane strain, axisymmetric) | Pro  | **missing**                                                                                                                                                                                                                                                                                                                                                                             | unlisted                                                 | CPS6, CPE6, CAX6                                                                                                                                                                                            | 2D order-2 triangles on a section face                   | Lamé cylinder as axisymmetric (already a 3D case)                                                                                                                                                                            | M      |
| ST-20 | Copy a study (to a new name or another type)                 | Std  | **has**: `study.copy` (`packages/study/src/copy.ts`, `packages/session-core/src/files.ts`); keeps what the new type accepts by `ANALYSIS_KIND` and says what it dropped; app "Copy study…"                                                                                                                                                                                              | unlisted                                                 | –                                                                                                                                                                                                           | –                                                        | `apps/server/test/study-copy.test.ts`: static → frequency drops the loads and the safety-factor target, in words                                                                                                             | –      |

### Fixtures

| #    | Capability                                                          | Tier  | Loadpath today                                                                                                                                                             | PRD      | CalculiX 2.24                                                                                                      | Gmsh                                                  | Verification                                                                                 | Effort |
| ---- | ------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| FX-1 | Fixed                                                               | Std   | **has**: `SUPPORT_KINDS` (`packages/contracts/src/commands.ts`), `supportRows` (`packages/solver-calculix/src/constraints.ts`)                                             | M8       | `*BOUNDARY`                                                                                                        | –                                                     | Every current case                                                                           | –      |
| FX-2 | Roller/slider                                                       | Std   | **has** as `sliding`; any orientation through `*EQUATION`                                                                                                                  | M8       | `*BOUNDARY`, `*EQUATION`                                                                                           | –                                                     | `axial-bar`                                                                                  | –      |
| FX-3 | Fixed hinge                                                         | Std   | **has** as `pinned` on cylinders                                                                                                                                           | M8       | `*EQUATION` (radial and axial rows)                                                                                | –                                                     | `ss-plate-pressure` hinge holes                                                              | –      |
| FX-4 | Symmetry                                                            | Std   | **partial**: `sliding` on a plane is the solid symmetry condition, but there is no `symmetry` kind, no check that the plane cuts the part, and nothing for shell rotations | M8 ext   | `*BOUNDARY` / `*EQUATION`; shells add rotation dofs 4–6                                                            | –                                                     | Quarter `plate-hole-kt` against the full plate                                               | S      |
| FX-5 | Per-direction fixtures (flat faces, cylindrical faces, a reference) | Std   | **missing**: no component restraints (radial, circumferential, axial, or X/Y/Z); a reference direction is to take `DirectionSchema` (`{normal}`, `{along}`, LD-14)         | M8 ext   | `*TRANSFORM` (rectangular or cylindrical) with `*BOUNDARY` per dof, or `*EQUATION` rows (as `constraints.ts` does) | –                                                     | Thick cylinder with axial restraint only, Lamé (`lame-cylinder`)                             | S      |
| FX-6 | Prescribed (non-zero) displacement                                  | Std   | **missing**                                                                                                                                                                | M8 ext   | `*BOUNDARY` with a value                                                                                           | –                                                     | Bar with an imposed end shortening, σ = Eδ/L (Timoshenko and Gere, _Mechanics of Materials_) | S      |
| FX-7 | Cyclic (circular) symmetry                                          | Std\* | **missing**                                                                                                                                                                | unlisted | `*TIE, CYCLIC SYMMETRY` plus `*CYCLIC SYMMETRY MODEL` (N, NGRAPH); `*SELECT CYCLIC SYMMETRY MODES` for frequency   | `gmsh.model.mesh.setPeriodic` so both cut faces match | Sector of `lame-cylinder` against the full cylinder; rotating disc (Timoshenko and Goodier)  | M      |
| FX-8 | Elastic support (foundation)                                        | Std\* | **missing**                                                                                                                                                                | M8 ext   | SPRING1 per face node with stiffness = foundation modulus × tributary area (`*SPRING, ELSET=`)                     | –                                                     | Hetényi, _Beams on Elastic Foundation_ (1946), long beam with a point load                   | S      |
| FX-9 | Bearing fixture (shaft in a bearing, rigid or flexible)             | Std\* | **missing**                                                                                                                                                                | M8 ext   | `*COUPLING` with `*KINEMATIC` (rigid) or `*DISTRIBUTING` plus SPRINGA (flexible) to a fixed reference node         | –                                                     | Simply supported shaft with a mid-span load, reactions by statics (Timoshenko and Gere)      | M      |

### Loads

| #     | Capability                                                                 | Tier  | Loadpath today                                                                                                                                                                                                                                                                                       | PRD    | CalculiX 2.24                                                                                               | Gmsh                                                               | Verification                                                                                                                                | Effort |
| ----- | -------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| LD-1  | Force                                                                      | Std   | **has**: `ForceLoadSchema`; consistent nodal loads (`packages/solver-calculix/src/loads.ts`)                                                                                                                                                                                                         | M9     | `*CLOAD`                                                                                                    | –                                                                  | `cantilever-end-load`                                                                                                                       | –      |
| LD-2  | Torque on a face                                                           | Std   | **missing** as a command; the adapter's `remote` load already takes a `moment` (`loads.ts`, `types.ts`)                                                                                                                                                                                              | M9 ext | `*CLOAD` from the distributing-coupling weights already in `loads.ts`                                       | –                                                                  | `torsion-shaft` with a torque in place of the paired forces                                                                                 | S      |
| LD-3  | Pressure                                                                   | Std   | **has**: exact consistent `*CLOAD`                                                                                                                                                                                                                                                                   | M9     | `*CLOAD` (`*DLOAD` P is avoided on purpose, see ARCHITECTURE)                                               | –                                                                  | `lame-cylinder`, `thick-sphere`                                                                                                             | –      |
| LD-4  | Gravity                                                                    | Std   | **has**                                                                                                                                                                                                                                                                                              | M9     | `*DLOAD, GRAV`                                                                                              | –                                                                  | `cantilever-self-weight`                                                                                                                    | –      |
| LD-5  | Centrifugal (angular velocity)                                             | Std   | **missing**                                                                                                                                                                                                                                                                                          | M9 ext | `*DLOAD, CENTRIF` (ω², a point and a direction of the axis; `dloads.f`)                                     | –                                                                  | Rotating solid and annular disc (Timoshenko and Goodier)                                                                                    | S      |
| LD-6  | Bearing load                                                               | Std   | **has**: sinusoidal pressure with an exact resultant                                                                                                                                                                                                                                                 | M9     | `*CLOAD`                                                                                                    | –                                                                  | Resultant equals the input (statics); pin-loaded lug by Peterson as a later case                                                            | –      |
| LD-7  | Remote load, direct transfer (force and moment)                            | Std   | **partial**: force only (`RemoteLoadSchema` has no moment); deformable only (A-remote in QUALITY-PLAN)                                                                                                                                                                                               | M9     | `*CLOAD` (current), or `*DISTRIBUTING COUPLING`                                                             | –                                                                  | VM180-style curved beam under an end moment, Winkler (Timoshenko and Goodier)                                                               | S      |
| LD-8  | Remote load, rigid connection; remote displacement                         | Std   | **missing**                                                                                                                                                                                                                                                                                          | M9 ext | `*RIGID BODY, NSET=, REF NODE=, ROT NODE=` or `*COUPLING` + `*KINEMATIC`; `*BOUNDARY` on the reference node | –                                                                  | Rigid end plate on a cantilever: tip rotation by beam theory                                                                                | S      |
| LD-9  | Remote mass                                                                | Std   | **missing**                                                                                                                                                                                                                                                                                          | M9 ext | MASS element with `*MASS, ELSET=` on the reference node, tied by `*RIGID BODY`                              | –                                                                  | Cantilever with a tip mass: frequency by Rayleigh (Blevins); static weight by statics                                                       | S      |
| LD-10 | Distributed mass                                                           | Std\* | **missing**                                                                                                                                                                                                                                                                                          | M9 ext | MASS elements on face nodes, by tributary area                                                              | –                                                                  | Plate with added mass: frequency shift by Rayleigh (Blevins)                                                                                | S      |
| LD-11 | Temperature (uniform, or from a thermal study)                             | Std   | **has**: `load.add {kind: "temperature"}` (uniform, stress-free at a reference); static and thermal stress; case `bar-fixed-ends-thermal`                                                                                                                                                            | N1     | `*TEMPERATURE` (values or `FILE=`), `*EXPANSION`, `*INITIAL CONDITIONS, TYPE=TEMPERATURE`                   | –                                                                  | Bar with fixed ends, σ = −EαΔT                                                                                                              | S      |
| LD-12 | Thermal loads (temperature, convection, heat flux, heat power, radiation)  | Pro   | **has**: `thermal.add` temperature, convection (given h), heat flux, heat power (faces or whole part), radiation; time profiles for transient runs                                                                                                                                                   | N1     | `*BOUNDARY` dof 11, `*FILM`, `*DFLUX`, `*CFLUX`, `*RADIATE`                                                 | –                                                                  | Incropera (as ST-4)                                                                                                                         | M      |
| LD-13 | Part of a face (patch / split line)                                        | Std   | **has**: `{patch}` targets for support.add and load.add, a disc or rectangle on one flat face (`packages/contracts/src/selector.ts`, `packages/study/src/patch.ts`), imprinted before meshing (`packages/mesher-gmsh/python/imprint.py`)                                                             | M9 ext | Node and element-face sets of the imprinted region                                                          | `occ.fragment` with a planar disc or rectangle; face tags restored | `apps/server/test/patch-load.test.ts`: reaction p·πr² and stress under the patch in laterally confined compression (Timoshenko and Goodier) | –      |
| LD-14 | Direction from the part (normal to a face, along an edge or a hole's axis) | Std   | **has**: `{normal}` and `{along}` directions with `reverse` for force, bearing and remote loads (`packages/contracts/src/direction.ts`), kept as a re-matched target and worked out on the current part (`packages/study/src/direction.ts`), refused with `DirectionNotPlanar` and `DirectionNoAxis` | M9     | `*CLOAD` along the resolved vector                                                                          | –                                                                  | `packages/study/test/direction.test.ts`: a face tilted 10° on re-import turns the load with it                                              | –      |

### Connections

| #     | Capability                                          | Tier  | Loadpath today                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | PRD                                        | CalculiX 2.24                                                                                                                                                                                                          | Gmsh                                                                      | Verification                                                                                                                                                                     | Effort |
| ----- | --------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CN-1  | Bonded, touching bodies (compatible mesh)           | Std   | **partial**: the mesher fragments touching solids so they share nodes (`packages/mesher-gmsh/python/common.py`, `occ.fragment`), but every body gets one material and the `FreeBody` fix says bodies cannot be bonded (`packages/study/src/checks.ts`)                                                                                                                                                                                                                                     | H5                                         | Shared nodes; one `*SOLID SECTION` per body element set                                                                                                                                                                | `occ.fragment` (today); physical groups per body                          | Bar split in two at mid-length gives `axial-bar`'s answer                                                                                                                        | S      |
| CN-2  | Bonded, gap or incompatible mesh                    | Std   | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | H5                                         | `*TIE` (`POSITION TOLERANCE=`, `ADJUST=NO`) between element-face `*SURFACE`s                                                                                                                                           | Mesh bodies without fragmenting; find face pairs by proximity and normals | Cantilever cut at mid-length, the halves meshed at different sizes: `cantilever-end-load`'s answer                                                                               | M      |
| CN-3  | Allow penetration (bodies not connected)            | Std   | **has** (assemblies spec 04): a pair set free is unzipped after meshing (`packages/mesher-gmsh/src/unzip.ts`), so the mesh, face ids and mesh cache never change with a connection; how far one body moves into the other after loading is measured and reported with contact as its fix (`apps/server/src/pipeline/interfaces.ts`)                                                                                                                                                        | H5                                         | Nothing to write                                                                                                                                                                                                       | Skip `fragment` between the pair                                          | `stacked-blocks-free`: the supports carry each block's own load, the overlap is reported                                                                                         | S      |
| CN-4  | No-penetration contact                              | Std   | **has** (assemblies spec 05): face-to-face penalty contact per pair with a derived slope K = 10 E/h, frictionless or Coulomb friction (never guessed), increments with progress and cancel; CF, CSTR and CDIS read fail-closed; per-pair force, area, peak pressure and closed/sliding/open state; trust checks for convergence, overlap (one stiffened re-solve), chatter, stabilising springs and body balance with the contact force; a contact-state comparison on the refined mesh    | H9 (2026-12-03)                            | `*CONTACT PAIR` (`TYPE=SURFACE TO SURFACE`), one `*SURFACE INTERACTION` per pair, `*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR` (never `HARD`), `*FRICTION`, `*CONTROLS, PARAMETERS=CONTACT` with no random removal | Touching pairs unzipped (spec 04)                                         | Hertz sphere and cylinder on a flat (Johnson, _Contact Mechanics_), patch test, compressed and opening blocks, friction hold, slip and slip onset (`benchmarks/cases`)           | L      |
| CN-5  | Shrink fit                                          | Std   | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | H9                                         | Contact with initial overclosure                                                                                                                                                                                       | Overlapping solids kept apart                                             | Lamé interference fit (Timoshenko, _Strength of Materials_ II)                                                                                                                   | M      |
| CN-6  | Virtual wall                                        | Std   | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | H9                                         | Contact against a rigid surface                                                                                                                                                                                        | –                                                                         | –                                                                                                                                                                                | M      |
| CN-7  | Bolt connector (no pretension)                      | Std   | **has** (assemblies spec 08; preload is CN-8): one bolt per coaxial hole stack, ISO metric sizes and property classes, a knotted B32 shank between rigid spiders on the head and nut bearing rings; per-bolt tension, shear, bending and a safety factor against proof stress (`packages/solver-calculix/src/connectors/bolt.ts`)                                                                                                                                                          | H5 ext                                     | B31 beam (`*BEAM SECTION, SECTION=CIRC`) between two `*RIGID BODY` (or `*COUPLING`, `*KINEMATIC`) spiders on head and nut faces                                                                                        | Bodies not fused at the bolt                                              | Bolted lap joint: bolt axial and shear force by statics                                                                                                                          | M      |
| CN-8  | Bolt pretension                                     | Std   | **has** (assemblies spec 09): a preload force bounded by the proof load, a tightening step through a pretension node at the bolt's head end and `*BOUNDARY, FIXED` on it in the service step; per bolt the preload reached and the final tension, per clamped interface the clamp force before and after, the joint constant, closed/opening/separated and friction utilisation; a `preload` trust check and a `noSeparation` criterion (`apps/server/src/pipeline/connectors/preload.ts`) | H9 (needs CN-4)                            | `*PRE-TENSION SECTION` (`SURFACE=`, `NODE=`)                                                                                                                                                                           | –                                                                         | Preload only, preload plus pull (statics identity, joint constant against the frustum), near and past separation, skew bolt, bonded plates (`benchmarks/cases/preloaded-bolt-*`) | M      |
| CN-9  | Pin connector                                       | Std   | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | H5 ext                                     | `*COUPLING` + `*KINEMATIC` on each hole to a reference node; `*EQUATION` ties the two nodes' translations; SPRINGA for an optional rotational stiffness                                                                | –                                                                         | Clevis: pin shear force by statics                                                                                                                                               | M      |
| CN-10 | Spring (axial and shear; six-stiffness spring)      | Std   | **has** (assemblies spec 07): SPRING2 elements between linear rigid spiders referenced at the spring's centre, axial, shear, bending and torsion (`connectors/spring.ts`)                                                                                                                                                                                                                                                                                                                  | M9 ext                                     | SPRINGA between `*DISTRIBUTING` coupling reference nodes; SPRING2 per dof for the six-stiffness form                                                                                                                   | –                                                                         | Bar in series with a spring: δ = F/k + FL/AE                                                                                                                                     | S      |
| CN-11 | Rigid link between faces                            | Std   | **has** (assemblies spec 07): one linear rigid spider over every face of the link (`connectors/rigid.ts`)                                                                                                                                                                                                                                                                                                                                                                                  | M9 ext                                     | `*RIGID BODY, NSET=`                                                                                                                                                                                                   | –                                                                         | Two cantilevers tied at their tips: tip deflection by beam theory                                                                                                                | S      |
| CN-12 | Linkage rod (hinged at both ends)                   | Std\* | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | M9 ext                                     | T3D2 truss between two `*DISTRIBUTING` coupling reference nodes                                                                                                                                                        | –                                                                         | Two-bar truss by statics                                                                                                                                                         | S      |
| CN-13 | Bearing connector (shaft to housing)                | Std\* | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | H5 ext                                     | `*COUPLING` on shaft and housing faces; SPRINGA radial and axial                                                                                                                                                       | Bodies not fused                                                          | Shaft on two bearings: reactions by statics                                                                                                                                      | M      |
| CN-14 | Edge weld (forces along a weld line; size estimate) | Pro   | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | H6 ext; sizing to a code is a **non-goal** | Shell edges tied (`*TIE`); line forces from `*SECTION PRINT` (SOF, SOM)                                                                                                                                                | Shell mesh (SB-1)                                                         | Fillet weld line force for a lap joint by statics (Shigley)                                                                                                                      | M      |
| CN-15 | Spot weld                                           | Std\* | **missing**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | H6 ext                                     | B31 beam between shell nodes, or `*MPC, BEAM`                                                                                                                                                                          | Shell mesh with a node at each spot                                       | Lap joint by statics                                                                                                                                                             | M      |

### Mesh

| #    | Capability                                            | Tier | Loadpath today                                                                                                                                                                                                     | PRD | CalculiX 2.24                                                                              | Gmsh                                              | Verification                                                                             | Effort |
| ---- | ----------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| MS-1 | Automatic (standard) mesh                             | Std  | **has**: `autoMesh` (`packages/mesher-gmsh/src/auto-mesh.ts`), thin-wall rule (`thin-walls.ts`)                                                                                                                    | M10 | C3D10                                                                                      | `mesh_step.py`                                    | Every case                                                                               | –      |
| MS-2 | Curvature-based sizing                                | Std  | **has**: curvature size ladder in `packages/mesher-gmsh/python/mesh_step.py`; small holes and fillets refined to their radius                                                                                      | M10 | –                                                                                          | Curvature sizing                                  | `plate-hole-kt`                                                                          | –      |
| MS-3 | Mesh control (local size)                             | Std  | **has**: `mesh.refine` on faces or inside a ball, drawn on the part (tint or ball outline)                                                                                                                         | M10 | –                                                                                          | Ball and distance fields (`ball_field.py`)        | –                                                                                        | –      |
| MS-4 | Draft-quality (linear) mesh                           | Std  | **missing**, on purpose: linear tets are stiff and the verdict would have to refuse most of them                                                                                                                   | –   | C3D4                                                                                       | Order 1                                           | –                                                                                        | S      |
| MS-5 | Mesh quality plot (aspect ratio, Jacobian)            | Std  | **has**: each element's minimum SICN from the mesher; `results.render "meshQuality"` and the app's Mesh quality plot colour the mesh, legend "Poor below 0.2"                                                      | M4  | –                                                                                          | `gmsh.model.mesh.getElementQualities` (`minSICN`) | `apps/server/test/mesh-generate.test.ts`                                                 | S      |
| MS-6 | h-adaptive refinement to a target                     | Std  | **partial**: the singularity re-solve refines hot spots to half size (`apps/server/src/pipeline/singularity.ts`); H1 (user-chosen convergence) is not built                                                        | H1  | `*REFINE MESH` (2.24; driven by ERR, ZZS or other fields, `LIMIT=`) or Loadpath's own loop | Background size field from the error per element  | `plate-hole-kt` converges to Peterson's Kt from a coarse start                           | M      |
| MS-7 | p-adaptive refinement                                 | Std  | **missing**; CalculiX has no p-elements, so h-refinement of quadratic tets stands in                                                                                                                               | H1  | –                                                                                          | –                                                 | –                                                                                        | –      |
| MS-8 | Create mesh without running, mesh failure diagnostics | Std  | **has**: `mesh.generate` (app "Create mesh", MCP `study_run {mesh: true}`) meshes without solving and the next run reuses the mesh; a failed mesh names its faces in words, highlights them and offers Refine here | M10 | –                                                                                          | `gmsh.logger` surface tags of a failed 2D/3D step | `apps/server/test/mesh-generate.test.ts`, `packages/mesher-gmsh/test/dirty-step.test.ts` | S      |

### Shells and beams

| #    | Capability                                                     | Tier | Loadpath today                                                       | PRD    | CalculiX 2.24                                                                                                                                                                | Gmsh                                                                                                              | Verification                                                                                                                                                | Effort |
| ---- | -------------------------------------------------------------- | ---- | -------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| SB-1 | Shells from surface bodies, thin and thick, thickness per face | Std  | **missing**: a STEP with surfaces only fails `NoSolid` (`common.py`) | H6     | S6 (quadratic triangle) or S8R (8-node quad), `*SHELL SECTION`, `*NODAL THICKNESS`; ccx expands them to C3D15 and C3D20R; stresses at top, middle, bottom (SPOS, SMID, SNEG) | 2D order 2; S8R needs recombined quads with `Mesh.SecondOrderIncomplete=1`                                        | MacNeal and Harder, _Finite Elements in Analysis and Design_ 1 (1985) 3–20 (Scordelis-Lo roof, pinched cylinder); Timoshenko and Woinowsky-Krieger (plates) | L      |
| SB-2 | Shells from sheet-metal solids (mid-surface)                   | Std  | **missing**                                                          | H6     | As SB-1                                                                                                                                                                      | Gmsh has no mid-surface tool: SolidCraft must send the sheet-metal mid-surface, or a STEP with surfaces is needed | `ss-plate-pressure` as a shell                                                                                                                              | L      |
| SB-3 | Mixed shells and solids                                        | Std  | **missing**                                                          | H6     | `*TIE` of shell edges to solid faces (or `*MPC`)                                                                                                                             | Both meshes, not fragmented                                                                                       | Plate with a solid boss: the plate result away from the boss matches SB-1                                                                                   | M      |
| SB-4 | Layered composite shells                                       | Prem | **missing**                                                          | N2 ext | `*SHELL SECTION, COMPOSITE` with `*ORIENTATION` per layer                                                                                                                    | As SB-1                                                                                                           | Jones, _Mechanics of Composite Materials_ (laminate bending)                                                                                                | M      |
| SB-5 | Beams and trusses (structural members)                         | Std  | **missing**                                                          | H6     | B32R (or B31), T3D2; `*BEAM SECTION, SECTION=RECT`, `CIRC`, `PIPE`, `BOX`, or `*BEAM GENERAL SECTION`; normal direction on the section card                                  | 1D order 2 on curves from STEP wires or from SolidCraft frames                                                    | Roark, _Formulas for Stress and Strain_ (cantilever, portal frame); Timoshenko and Gere                                                                     | L      |
| SB-6 | Beam joints                                                    | Std  | **missing**                                                          | H6     | Shared nodes; `*EQUATION` for released dofs                                                                                                                                  | Curves fragmented at intersections                                                                                | Portal frame reactions (Roark)                                                                                                                              | S      |
| SB-7 | Beam diagrams (axial, shear, moment, torque)                   | Std  | **missing**                                                          | H6     | `*EL FILE, SECTION FORCES` (SF)                                                                                                                                              | –                                                                                                                 | Simply supported beam moment diagram (statics)                                                                                                              | S      |

### Materials

| #    | Capability                                  | Tier | Loadpath today                                                                                                                                                                                                   | PRD    | CalculiX 2.24                                                                                                        | Gmsh                      | Verification                                                                             | Effort |
| ---- | ------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| MA-1 | Linear isotropic, library and custom        | Std  | **has**: `packages/contracts/src/materials.ts`, `material.assign`                                                                                                                                                | M7     | `*ELASTIC` (ISO), `*DENSITY`                                                                                         | –                         | Every case                                                                               | –      |
| MA-2 | A material per body                         | Std  | **missing**: one material per study (`Study.material` in `packages/study/src/model.ts`)                                                                                                                          | M7, H5 | One `*MATERIAL` and `*SOLID SECTION, ELSET=` per body                                                                | Physical group per volume | Bimetal bar in tension: rule of mixtures by hand                                         | S      |
| MA-3 | Orthotropic (and anisotropic)               | Std  | **missing**                                                                                                                                                                                                      | N2     | `*ELASTIC, TYPE=ENGINEERING CONSTANTS` (or `ORTHO`, `ANISO`); `*ORIENTATION, SYSTEM=`; `ORIENTATION=` on the section | –                         | Off-axis tension of an orthotropic bar, E(θ) (Jones, _Mechanics of Composite Materials_) | M      |
| MA-4 | Temperature-dependent properties            | Std  | **missing**                                                                                                                                                                                                      | N1     | Temperature column on `*ELASTIC`, `*EXPANSION`, `*CONDUCTIVITY`                                                      | –                         | Bar with E(T) under a uniform temperature: hand calculation                              | S      |
| MA-5 | Thermal properties in the library (k, α, c) | Std  | **has**: conductivity, expansion, specific heat and their reference temperature, cited per library row; custom and company materials take them                                                                   | N1     | `*CONDUCTIVITY`, `*EXPANSION`, `*SPECIFIC HEAT`                                                                      | –                         | Datasheet values with their source, as the library does today                            | S      |
| MA-6 | S-N curves                                  | Std  | **has**: seven MIL-HDBK-5J fits in the library (`material-rows.ts`); custom and company materials carry an endurance limit, a Basquin fit or measured points, each with its source (`material-fatigue-input.ts`) | N5     | –                                                                                                                    | –                         | Published S-N data with its source (Shigley's estimates where no curve is published)     | S      |
| MA-7 | Company materials and engineering standards | Std  | **has**: `loadpath.standards.json` (`packages/contracts/src/standards.ts`, [STANDARDS.md](STANDARDS.md)): company materials, forbidden ones, a minimum safety factor, required checks, report metadata           | –      | –                                                                                                                    | –                         | `apps/server/test/standards.test.ts`                                                     | –      |

### Results

| #      | Capability                                      | Tier  | Loadpath today                                                                                                                                                                                                                                                                         | PRD      | CalculiX 2.24                                                                                                                                                                                                                                                                                            | Gmsh     | Verification                                                                                        | Effort |
| ------ | ----------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------- | ------ |
| RS-1   | von Mises, displacement, factor of safety       | Std   | **has**: `RESULT_FIELDS` (`commands.ts`), `RESULT_FIELD_PRESENTATION` (`packages/viewport/src/fields.ts`)                                                                                                                                                                              | M11      | `*NODE FILE` U, `*EL FILE` S                                                                                                                                                                                                                                                                             | –        | Suite                                                                                               | –      |
| RS-2   | Stress components (SX … TYZ)                    | Std   | **partial**: the tensor is read (`parseFrd`, `packages/solver-calculix/src/readers.ts`) but is not a plot, probe or render field                                                                                                                                                       | M11      | S                                                                                                                                                                                                                                                                                                        | –        | `lame-cylinder` radial and hoop stresses                                                            | S      |
| RS-3   | Principal stresses P1, P2, P3                   | Std   | **partial**: P1 and P3 are plots in the app, `view.set`, `results.render` and the CLI on a diverging map centred on zero (`principalMax`, `principalMin`); P2 is published but not a plot                                                                                              | M11      | Derived from S                                                                                                                                                                                                                                                                                           | –        | `torsion-shaft`: P1 = −P3 = τ                                                                       | S      |
| RS-4   | Stress intensity (P1 − P3)                      | Std   | **missing**                                                                                                                                                                                                                                                                            | M11 ext  | Derived                                                                                                                                                                                                                                                                                                  | –        | As RS-3                                                                                             | S      |
| RS-5   | Strain components and equivalent strain         | Std   | **missing**                                                                                                                                                                                                                                                                            | M11 ext  | `*EL FILE` E                                                                                                                                                                                                                                                                                             | –        | `axial-bar`: ε = σ/E                                                                                | S      |
| RS-6   | Strain energy (density and total)               | Std   | **missing**                                                                                                                                                                                                                                                                            | M11 ext  | `*EL FILE` ENER; `*EL PRINT` ELSE (per element)                                                                                                                                                                                                                                                          | –        | Clapeyron: total strain energy = F·δ/2 on `cantilever-end-load`                                     | S      |
| RS-7   | Error estimate (energy-norm error plot)         | Std   | **missing** (A-error in `docs/QUALITY-PLAN.md`)                                                                                                                                                                                                                                        | M4, H1   | `*EL FILE` ERR (and ZZS, the recovered stress)                                                                                                                                                                                                                                                           | –        | Zienkiewicz and Zhu, _IJNME_ 24 (1987) 337–357: the error falls under refinement on `plate-hole-kt` | S      |
| RS-8   | Reaction forces per fixture                     | Std   | **has**: `reactions` in `ResultSummary`, `*NODE PRINT` RF totals                                                                                                                                                                                                                       | M11      | RF                                                                                                                                                                                                                                                                                                       | –        | Equilibrium check on every case                                                                     | –      |
| RS-9   | Reaction moments                                | Std   | **missing** (A-moments)                                                                                                                                                                                                                                                                | M11      | From nodal RF about a point (already read as `nodalReactions`)                                                                                                                                                                                                                                           | –        | `cantilever-end-load`: root moment = F·L                                                            | S      |
| RS-10  | Free-body forces (forces through a cut)         | Std   | **missing**                                                                                                                                                                                                                                                                            | M11 ext  | `*SECTION PRINT` (SOF, SOM, SOAREA) on an element-face surface                                                                                                                                                                                                                                           | –        | Cut through a cantilever: shear F and moment F·(L − x)                                              | S      |
| RS-11  | Probe (point and region)                        | Std   | **has**: `results.probe` (`PointProbe`, `RegionProbe`)                                                                                                                                                                                                                                 | M11      | –                                                                                                                                                                                                                                                                                                        | –        | Suite                                                                                               | –      |
| RS-12  | List results (tables, export)                   | Std   | **has** (W1-results): `results.list` along a path or over faces, JSON or CSV with units; the benchmark lists the `lame-cylinder` wall                                                                                                                                                  | M13      | –                                                                                                                                                                                                                                                                                                        | –        | Path through `lame-cylinder` wall against Lamé                                                      | S      |
| RS-13  | Section clipping (plane, cylinder, sphere)      | Std   | **partial** (W1-results): any plane (an axis, a vector, through a point, the weakest spot or a flat face's own plane) filled from the volume field, app and headless (`view.set`/`results.render { clip }`, `results.list { section }`), probes on the cut face; no cylinder or sphere | M11 ext  | –                                                                                                                                                                                                                                                                                                        | –        | Section through `lame-cylinder` shows the Lamé gradient                                             | M      |
| RS-14  | Iso clipping (surfaces of equal value)          | Std   | **missing**                                                                                                                                                                                                                                                                            | M11 ext  | –                                                                                                                                                                                                                                                                                                        | –        | Visual (gallery state); value on the iso surface matches its level                                  | M      |
| RS-15  | Compare results (side by side)                  | Std   | **partial**: `results.compare`, `results.render { compare }` (side by side on one scale, or the difference on one mesh), Compare with previous run in the app; one previous run only, no sweep rows                                                                                    | N3       | –                                                                                                                                                                                                                                                                                                        | –        | Two sweep rows shown side by side match their single runs                                           | M      |
| RS-16  | Load path plot (regions that carry the load)    | Std\* | **missing**                                                                                                                                                                                                                                                                            | unlisted | Derived from strain energy density (RS-6)                                                                                                                                                                                                                                                                | –        | Property test: removing the faintest region changes compliance less than removing the strongest     | S      |
| RS-17  | Deformed shape and animation                    | Std   | **has**: automatic, true-scale (×1) or set deformation scale, stated in every legend and caption; undeformed outline over the deformed shape; app, headless, CLI, `view.set` and `results.render`                                                                                      | M11      | –                                                                                                                                                                                                                                                                                                        | –        | –                                                                                                   | –      |
| RS-18  | Report                                          | Std   | **has**: `report.export` (`packages/report/`)                                                                                                                                                                                                                                          | M17      | –                                                                                                                                                                                                                                                                                                        | –        | –                                                                                                   | –      |
| RS-18b | Results files to share (viewer, VTU, animation) | Std   | **has** (W1-results): `results.export { format: "viewer"                                                                                                                                                                                                                               | "vtu"    | "gif" }`: one offline HTML page (part, three plots, legend, verdict and quality; turn, zoom, deform, animate), VTU (quadratic tetrahedra, every nodal field, full precision) for ParaView, a looping GIF of the deformation; app Export menu and Results tab, MCP `report_export`, CLI `loadpath export` | unlisted | –                                                                                                   | –      | `apps/server/test/results-export.test.ts` (Chromium offline from file://, VTK reads the VTU back, GIF frames and loop) | –   |
| RS-19  | Run history of a result across design changes   | Std   | **missing**                                                                                                                                                                                                                                                                            | unlisted | –                                                                                                                                                                                                                                                                                                        | –        | –                                                                                                   | S      |
| RS-20  | Legend range and above-max colour               | Std   | **has**: automatic, scale to yield (or target), or a set min and max per plot; values past the max in a distinct grey; singular regions stay hatched                                                                                                                                   | M11      | –                                                                                                                                                                                                                                                                                                        | –        | `packages/viewport/test/plot-options.test.ts`                                                       | –      |
| RS-21  | Areas below factor of safety                    | Std   | **has**: the two-colour below-target view (`fos: "belowTarget"`) and the share of trusted volume below target in `results.summary` (`peaks.safetyFactor.belowTarget`)                                                                                                                  | M11      | –                                                                                                                                                                                                                                                                                                        | –        | `apps/server/test/below-target.test.ts`                                                             | –      |
| RS-22  | Hot-spot evidence and isolate                   | Std   | **has**: each singularity carries its stress on both meshes, shown on the part, PNG, verdict, summary and report; isolate dims all but the excluded regions                                                                                                                            | M11      | Two solves (singularity check)                                                                                                                                                                                                                                                                           | –        | `packages/viewport/test/plot-options.test.ts`                                                       | –      |

### Load cases

| #    | Capability                                        | Tier | Loadpath today | PRD    | CalculiX 2.24                                                             | Gmsh | Verification                                                             | Effort |
| ---- | ------------------------------------------------- | ---- | -------------- | ------ | ------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------ | ------ |
| LC-1 | Primary load cases (named sets of loads)          | Pro  | **missing**    | H2 ext | One `*STEP` / `*STATIC` per case, loads with `OP=NEW`; one deck, one mesh | –    | Each case equals the same loads solved alone                             | M      |
| LC-2 | Combinations (linear formulas over primary cases) | Pro  | **missing**    | H2 ext | None: superposition of the case fields in Loadpath                        | –    | Superposition: a combination equals a single run with the combined loads | S      |

### Counts

| Status  | Rows |
| ------- | ---- |
| has     | 44   |
| partial | 11   |
| missing | 50   |
| Total   | 105  |

Of the 50 missing rows, two stay PRD non-goals (ST-11 drop test, the dynamic half of ST-12), two carry a code-check part that is a non-goal while the rest is buildable (ST-17,
CN-14), and ten are unlisted in the PRD (ST-13 to ST-19, FX-7, RS-16, RS-19). Two are
deliberately not built (MS-4 draft mesh, MS-7 p-adaptive). Contact (CN-4, CN-5, CN-6, CN-8) moved
into the build on 2026-12-03 as PRD row H9, and nonlinear static (the static half of ST-12) on
2026-12-10 as H10.

Kinematic motion (time-based and event-based) and the material web portal are in the vendor's
matrix but are not FEA, so they are left out. The vendor's beginner wizard is covered by Loadpath's
guided agent flow.

## 2. What keeps users on the commercial tool

Missing study types are not the main reason a SolidWorks Simulation user stays put. These are, in
our judgement of how often each one ends an evaluation, highest first. Four of them are already
being worked on outside this plan (marked **in progress**); this plan does not schedule them, but
the waves below must not collide with them.

| Rank | Reason                                                                         | Loadpath today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Smallest credible answer                                                                                                                                                                                                                                                       | Effort | Where                                                             |
| ---- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ----------------------------------------------------------------- |
| 1    | **Assemblies: contact and connectors.** Most of their real jobs are assemblies | Touching solids are fused into one conformal body with one material (CN-1); no ties across gaps, no free pairs, no contact, no bolts, pins or springs. The `FreeBody` fix tells users bodies cannot be bonded                                                                                                                                                                                                                                                                                                                                                 | Bonded by default with per-body materials and ties across small gaps; free pairs; no-penetration contact (frictionless and with friction) with a convergence check; bolt, pin, spring and rigid connectors with their forces in the summary                                    | L      | Wave 2, ahead of the new study types                              |
| 2    | **Platform: Windows.** Most of these users are on Windows                      | `packaging/` has lock files for `win-64`, `linux-64`, `osx-64` and `osx-arm64`, but only the macOS arm64 DMG is built and proven offline (PRD open question note); PaStiX ccx is not built for Windows                                                                                                                                                                                                                                                                                                                                                        | A signed Windows installer that passes `node packaging/src/verify.ts --solve` with an empty environment, with the PaStiX ccx or a documented SPOOLES fallback                                                                                                                  | M      | **In progress** (Windows packaging)                               |
| 3    | **CAD round-trip: keep the setup when the geometry changes**                   | Named sets keep fingerprints and re-match on `study.open` (`packages/study/src/rematch.ts`, `attachGeometry` in `packages/session-core/src/files.ts`), with `needs-confirmation` when unsure. `geometry.import` over an open study re-matches every target and answers the report; `selection.confirm` settles a waiting target; `bun run bench:rematch` measures 91% kept (100% kept or one confirmation, 0 wrong) over 23 edits (`benchmarks/REPORT.md`). There is no live SolidCraft link yet (`study.sweep` refuses SolidCraft parameters, `analysis.ts`) | Re-import keeps the setup: `geometry.import` over an open study re-matches every target and reports it; a benchmark of re-import edits (hole moved, fillet added, wall thickened) with a published match rate against O4's 90%; then the SolidCraft live link (M12)            | M      | Wave 1 (W1-rematch)                                               |
| 4    | **Robustness on dirty real-world CAD**                                         | The SimJEB harness (`benchmarks/src/simjeb*.ts`, dataset by Whalen, Beyene and Mueller, _Computer Graphics Forum_ 40(5), 2021, doi:10.1111/cgf.14353) has run ten brackets locally (`benchmarks/runs/simjeb/`): bracket 124 never got past import, bracket 0 spends 320 s re-meshing the whole part after a surface fails (`docs/QUALITY-PLAN.md`, A-mesh-retry), and the one published run (bracket 339) failed in set-up on a command-decoding bug. No SimJEB section is in `benchmarks/REPORT.md` yet                                                      | Publish the SimJEB pass rate in `REPORT.md`; re-mesh only the failing surface; name the face and the fix in every failure                                                                                                                                                      | M      | **In progress** (robust import and meshing)                       |
| 5    | **Speed on large models**                                                      | A local measurement with the SPOOLES build: a 170k-element L-bracket solves in 140 s and a 475k-element one in 1,104 s (1,068 s in ccx); a 920k-element hook times out. The PRD target is 200k elements in 60 s. The PaStiX build exists (`scripts/build-ccx-pastix.sh`) but is not the bundle default. Benchmarks include the singularity re-solve (`ss-plate-pressure`, 116k elements, 280 s)                                                                                                                                                               | Measure first: `bun run bench:timings` publishes the per-stage table (`StageTimings` already exists in `packages/solver-calculix/src/types.ts`) for 50k, 200k and 500k elements with each solver. Then make PaStiX the bundled default and cap the singularity re-solve's cost | M      | Wave 1 (W1-speed), with packaging for the bundle choice           |
| 6    | **The answers differ from what they are used to**                              | Stress is ccx's nodal extrapolation, averaged (`*EL FILE` S); the element peak is read but only for the singularity check (`elementPeakVonMises`). Bearing load is a cosine pressure with an exact resultant; remote load is deformable only. Nothing in the app explains these choices                                                                                                                                                                                                                                                                       | A "how Loadpath computes results" page; an averaged or element stress switch on stress plots so users can reproduce their old numbers; rigid remote loads (LD-8)                                                                                                               | S      | Doc **in progress**; switch **done** (W1-error); LD-8 in wave 4   |
| 7    | **Results tooling: section clipping, list results**                            | Probes and region statistics only (RS-11, RS-12); no section view, no table or CSV of values along a path or over faces                                                                                                                                                                                                                                                                                                                                                                                                                                       | A plane section filled from the volume field, in the app and the headless renderer; `results.list` with JSON and CSV                                                                                                                                                           | M      | Wave 1 (W1-results)                                               |
| 8    | **Report formats for design reviews: DOCX and PDF**                            | HTML only; `markdown` and `pdf` are in `REPORT_FORMATS` but answer `UnsupportedFormat` (`packages/session-core/src/report.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                | PDF and DOCX from the same report model                                                                                                                                                                                                                                        | M      | **In progress** (DOCX and PDF reports)                            |
| 9    | **Material library breadth**                                                   | Seven library materials, each with its source (`packages/contracts/src/materials.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | The common engineering alloys and printing plastics with sources, and thermal properties for wave 3                                                                                                                                                                            | M      | **In progress** (material library); thermal columns in W3-thermal |
| 10   | **Validation pedigree, support and training**                                  | A public report: 17 of 17 cases, 4 cross-checks, 12 CalculiX decks (`benchmarks/REPORT.md`). No NAFEMS cases beyond LE1 (licensing question open), no tutorials, no support channel                                                                                                                                                                                                                                                                                                                                                                           | Every wave adds its cited cases to the report; the demo tour doubles as tutorials; the PRD's NAFEMS licensing question gets answered; a support channel in the repo                                                                                                            | S each | Every wave; the NAFEMS question is the user's                     |

**Ordering decision.** The top five go ahead of the study-type waves: rank 1 is wave 2, ranks 3 and
5 are wave 1, and ranks 2 and 4 are already being built. Ranks 6 and 7 are cheap and touch the same
results code as the error estimate, so they ride in wave 1 too. Frequency and buckling (H3, H4)
move to wave 3; nothing in waves 1 and 2 blocks them, so a free agent may start wave 3 as soon as
wave 0 lands, within its own files.

## 3. Decisions the PRD has to make

### Contact is in (decided 2026-12-03)

The user asked for every switching blocker to be fixed, which includes no-penetration contact. The
PRD now lists contact as **H9**, and its non-goal reads "plasticity, large deformation and drop
test". Contact, shrink fits, the rigid wall and bolt pretension are in wave 2 (W2-contact).

### Nonlinear static is in (decided 2026-12-10)

The founder approved nonlinear static analysis, metal plasticity and large deformation, as a
deliberate change to the old non-goal. The PRD lists it as **H10**, and its non-goal now reads
"nonlinear dynamics". The scope is tight and trust comes first: isotropic hardening on a true
stress-strain curve that cites its source (a material without one is refused, never given an
invented curve), `NLGEOM` as a study option and a suggestion when a linear run turns far, the
contact and preload increment loop with the load ramped in increments, a verdict on plastic
strain (singular spots kept out, as for stress), an optional unload step for residual stress and
permanent set, and its own trust gates. Hyperelastic, foam, creep and deformation plasticity stay
out, as do kinematic hardening (a follow-up), damage and fracture.

### Requires a PRD change: still non-goals

None of these enter the build waves. Beyond what W2-contact and nonlinear static build, they need
**results over time** (dynamics) or a certification claim.

| Item                                                   | What CalculiX 2.24 offers                                                | What Loadpath would have to build                                                                                                                                                                 | Cost |
| ------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Nonlinear dynamic (ST-12)                              | `*DYNAMIC` (implicit; `EXPLICIT` parameter)                              | Results over time, an energy balance check                                                                                                                                                        | L    |
| Drop test (ST-11)                                      | `*DYNAMIC` with contact against a rigid floor; no dedicated drop keyword | Initial velocity from the drop height, W2-contact's rigid wall, time steps fine enough for the impact, results over time. The PRD also excludes explicit dynamics and crash, which a drop test is | L    |
| Code checks (pressure vessel ST-17, weld sizing CN-14) | Not CalculiX's job                                                       | Stating that a vessel or weld meets a code is a certification claim. The linearised stresses and weld line forces themselves are fine to report                                                   | M    |

### Not in the PRD yet

These do not reverse anything; they are absent from the requirement table. If the user adds them,
they become wave 9.

| Item                                                  | CalculiX route                                                                               | Cost |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---- |
| Modal time history and harmonic (ST-13, ST-14)        | `*MODAL DYNAMIC`, `*STEADY STATE DYNAMICS`, `*BASE MOTION`, `*MODAL DAMPING`; needs W3-modal | M    |
| Random vibration and response spectrum (ST-15, ST-16) | No keyword: Loadpath code over modal participation factors and mode shapes                   | L    |
| Transient thermal (ST-5)                              | `*HEAT TRANSFER` without `STEADY STATE`                                                      | M    |
| Submodeling (ST-18)                                   | `*SUBMODEL` with `*BOUNDARY, SUBMODEL`                                                       | L    |
| Cyclic symmetry (FX-7)                                | `*TIE, CYCLIC SYMMETRY`, `*CYCLIC SYMMETRY MODEL`                                            | M    |
| 2D simplification (ST-19)                             | CPS6, CPE6, CAX6                                                                             | M    |
| Stress linearisation without code checks (ST-17)      | Post-processing                                                                              | S    |
| Load path plot and run history (RS-16, RS-19)         | Post-processing                                                                              | S    |

## 4. Wave 0: the study-type abstraction

Today every layer assumes linear static: `writeDeck` writes `*STATIC`, `parseFrd` expects one
`DISP` and one `STRESS` block, `ResultSummary` has `peaks.vonMises`, the verdict speaks of safety
factor and displacement, the snapshot's `fields` are static fields, and `study.set` carries static
criteria. Wave 0 makes the analysis type a first-class, typed dimension of the study, so that each
later type is "add one entry to each table" and nothing else.

### The principle: one table per layer, keyed by type

The pattern is the one `apps/web/src/lib/item-kinds.tsx` uses for fixtures and loads (`SUPPORT_UI:
{ readonly [K in SupportKind]: SupportUi }`): a closed list of kinds in contracts, and in every
package one mapped-type table that must have an entry for every kind, so a new kind does not
compile until every layer says how it behaves. No other code branches on the type
(`P-no-kind-switch`).

```ts
// packages/contracts/src/analysis.ts
export const ANALYSIS_TYPES = ["static", "modal", "buckling", "thermal", "thermalStress"] as const
export type AnalysisType = (typeof ANALYSIS_TYPES)[number]
```

Wave 0 declares all five types. Static is migrated onto the tables; the other four get **stub
entries** that make `study.run` refuse with a new error, `AnalysisNotAvailable` (retry `never`,
fix: "This build cannot run a frequency study yet; switch the study type back with …"). The stubs
exist so the wave 3 agents each fill their own files without touching a shared union.

### How a study declares its type

The study gets one field, `analysis`, a union tagged by `type`. Each member carries its own
settings **and its own criteria**, so a modal study cannot hold a safety-factor target and a static
study cannot hold a frequency target: the invalid state does not exist.

```ts
// packages/contracts/src/analysis.ts (schemas; types shown)
type AnalysisSettings =
  | {
      type: "static"
      criteria: { targetSafetyFactor: number | null; maxDisplacement: Length | null }
    }
  | {
      type: "modal"
      modes: number /* 1..50, default 6 */
      range: { from: Frequency; to: Frequency } | null
      criteria: { minFrequency: Frequency | null; avoid: { from: Frequency; to: Frequency }[] }
    }
  | { type: "buckling"; modes: number /* default 4 */; criteria: { minLoadFactor: number | null } }
  | { type: "thermal"; criteria: { maxTemperature: Temperature | null } }
  | {
      type: "thermalStress"
      referenceTemperature: Temperature
      criteria: {
        targetSafetyFactor: number | null
        maxDisplacement: Length | null
        maxTemperature: Temperature | null
      }
    }
```

Commands, all through the existing catalog:

```jsonc
{ "cmd": "study.set", "analysis": { "type": "modal", "modes": 6 } }      // change type; setup items stay
{ "cmd": "study.set", "minFrequency": "100 Hz" }                          // criteria keys stay flat
{ "cmd": "study.set", "targetSafetyFactor": 2 }                           // still works for static
```

Criteria keys stay flat on `study.set` so today's scripts and evals keep working. The boundary
parses them into the current type's member; a key the type does not have fails with
`InvalidCommand`, naming the type and its keys ("A frequency study has no safety factor target; its
criteria are minFrequency and avoid."). Changing type keeps supports, loads and named sets, drops
criteria that do not carry over, and says so in the history sentence ("Changed the study to
Frequency (dropped the 2.0 safety factor target)"). One study file holds one study; comparing a
static and a frequency study of the same part is two files, which N3 (compare) can show side by
side. Study file v3 adds `analysis`; the v2 reader maps `criteria` onto `{ type: "static" }`
(`packages/study/src/file.ts`, alongside the existing `file-v1.ts`).

Units added to `packages/contracts/src/units.ts` in wave 0, so wave 3 agents never edit it:
`frequency` (Hz, kHz, rpm for speeds), `temperature` (°C, K, °F; stored as a branded `Celsius`,
offsets handled at the boundary), `conductivity` (W/(m·K), numerically equal to the internal
mW/(mm·K)), `filmCoefficient` (W/(m²·K)), `heatFlux` (W/m²), `power` (W), `expansion` (1/K),
`specificHeat` (J/(kg·K)), `angularVelocity` (rad/s, rpm). Each gets the bare-number and
wrong-dimension errors the existing dimensions have.

### The per-layer tables

| Package / file                              | Table (keyed by `AnalysisType`)                                                                                                                                                                                                                                                                                                                          | Replaces                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `packages/contracts/src/analysis.ts`        | `ANALYSIS_SCHEMAS`: settings and criteria schema; `ANALYSIS_FIELDS`: the result fields the type publishes (render and probe accept only these); `ANALYSIS_METRICS`: the sweep and `--assert` metric names (`sf`, `vm`, `u` for static; `f1` for modal; `bf` for buckling; `tmax` for thermal)                                                            | `RESULT_FIELDS` as one flat list; static-only `metricsOf`                        |
| `packages/study/src/analysis-kinds.ts`      | `ANALYSIS_KIND`: title ("Static", "Frequency", "Buckling", "Thermal", "Thermal stress"), which item kinds it uses (`required`, `used`, `ignored`), its extra pre-solve checks, `verdictOf`, criteria sentences for history and reports                                                                                                                   | Static assumptions in `checks.ts`, `verdict.ts`, `describe.ts`, `setup-items.ts` |
| `packages/solver-calculix/src/steps.ts`     | `STEPS`: per adapter step kind, its procedure card and how it solves (writes the deck, runs ccx, reads `.frd` and `.dat` into that kind's raw result). The static `*STEP` block and its output requests are `writeStaticBlock` in `static-step.ts`; the model part of the deck (nodes, elements, materials, sets, constraints) stays shared in `deck.ts` | The hard-coded `*STATIC` block and the single-block `parseFrd`                   |
| `apps/server/src/pipeline/kinds.ts`         | `PIPELINES`: request mapping (study → adapter request), which quality checks run, whether the singularity re-solve applies (stress types only), how fields are published, how the summary is built                                                                                                                                                       | The static-only flow in `run.ts` and `summary.ts`                                |
| `packages/viewport/src/fields.ts`           | `RESULT_FIELD_PRESENTATION` grows the new field keys (mode shape, temperature, heat flux, …), each with its plot name, unit, callouts and inversion                                                                                                                                                                                                      | –                                                                                |
| `packages/report/src/sections.ts`           | `REPORT_SECTIONS`: the results section per type (modes table, load factors table, temperature summary)                                                                                                                                                                                                                                                   | The static results section                                                       |
| `packages/text/src` (MCP and CLI formatter) | `SUMMARY_TEXT`: how `formatSummary` prints each type                                                                                                                                                                                                                                                                                                     | Static-only `formatSummary`                                                      |
| `apps/web/src/lib/analysis-kinds.ts`        | `ANALYSIS_UI`: icon, tooltip, criteria fields, the results folder's plot list                                                                                                                                                                                                                                                                            | Static-only results tree                                                         |

Adapters still do not import contracts (ARCHITECTURE "Adapters"). The solver has its own closed
list, `STEP_KINDS = ["static", "frequency", "buckle", "heat"]`, and the server maps contract types
onto it in one exhaustive table (`thermalStress` is `heat` then `static` on the same mesh). The
solver's entry point becomes `solve<K extends StepKind>(req: SolveRequest<K>): Effect<SolveResultOf<K>, SolverError>`;
`solveLinearStatic` stays as a thin alias so the benchmarks keep compiling.

### What the results look like in contracts

`ResultSummary` becomes a union tagged by `analysis`. The common part is unchanged in shape:
`status`, `verdict`, `quality` (still not optional), `mesh`, `units`. Each member adds its own
numbers:

```ts
type ResultSummary =
  StaticSummary | ModalSummary | BucklingSummary | ThermalSummary | ThermalStressSummary

interface StaticSummary extends Common<"static"> {
  peaks
  reactions
  appliedTotal
  singularities
} // today's fields

interface ModalSummary extends Common<"modal"> {
  modes: {
    n: number
    frequency: number // Hz
    participation: { x: number; y: number; z: number } // effective mass fraction, 0..1
    peak: { at: Vec3; region: string } // where the normalised shape moves most
  }[]
  massParticipation: { x: number; y: number; z: number } // sum over the modes found
  rigidModes: number // modes below 1 Hz in a free or partly held part, reported and skipped
}

interface BucklingSummary extends Common<"buckling"> {
  factors: { n: number; factor: number; peak: { at: Vec3; region: string } }[] // sorted by |factor|
  criticalLoads: { itemId: string; name: string; value: string }[] // first factor × each load, in the load's unit
  preload: { vonMises: Peak; safetyFactor: number | null } // the reference load's own stress
}

interface ThermalSummary extends Common<"thermal"> {
  temperature: { max: Extreme; min: Extreme; unit: "°C" }
  heatFlux: { max: Extreme; unit: "W/m^2" }
  boundaries: { itemId: string; name: string; heat: number /* W, + into the part */ }[]
}

interface ThermalStressSummary extends Common<"thermalStress"> {
  static: Omit<StaticSummary, keyof Common<"static">>
  temperature: ThermalSummary["temperature"]
}
```

The snapshot's `fields` follow the same union: modal publishes one vector field per mode
(normalised so the largest displacement is 1, unit `"relative"`, and the legend says so: a mode
shape has no physical size), buckling likewise per factor plus the preload's stress, thermal
publishes temperature and heat-flux magnitude. `results.render` and `results.probe` take an
optional `mode: n` for modal and buckling; asking for a field the type does not publish fails with
`InvalidCommand` listing the type's fields.

### The verdict per type

Outcomes stay one closed list with exhaustive maps (`VERDICT_WORD`, `VERDICT_PASS` in
`packages/study/src/verdict.ts`). Wave 0 adds `buckles` (pass false, the buckling analogue of
`yields`). Each type declares which outcomes it can give.

| Type           | Outcomes                                  | Headline examples                                                                                                                                                                                                    |
| -------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static         | holds, fails, yields, unchecked, refused  | Unchanged: "Fails: displacement 4.94 mm against a 3 mm limit, and safety factor 1.36 against a target of 2."                                                                                                         |
| Frequency      | holds, fails, unchecked, refused          | "Holds: the first mode is 142 Hz, above the 100 Hz target." "Fails: mode 2 is 118 Hz, inside the 110–130 Hz band to avoid." Unchecked: "The first mode is 142 Hz."                                                   |
| Buckling       | holds, fails, buckles, unchecked, refused | "Holds: buckles at 3.2× the load, above the target of 2." "Buckles: at 0.62× the load." A note when the preload yields first: "It yields at 0.8× the load, before it buckles, so the buckling factor is optimistic." |
| Thermal        | holds, fails, unchecked, refused          | "Holds: the hottest point is 84 °C, under the 100 °C limit."                                                                                                                                                         |
| Thermal stress | holds, fails, yields, unchecked, refused  | Static's headline, with the temperature range in `detail`                                                                                                                                                            |

### Trust checks per type

`QUALITY_CHECK_IDS` grows: `heatBalance`, `modesFound`, `rigidModes`. Each type lists its checks;
the badge rule (any fail → red, any warn → amber) is shared.

| Type           | Checks                                                                                                                                                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static         | Unchanged: equilibrium, mesh, singularity, convergence, rigidBody, solver                                                                                                                                                                                                                                         |
| Frequency      | mesh; solver; `modesFound` (asked for n, found n; fewer is a warning naming the range); `rigidModes` (an unsupported or partly held part is allowed, its near-zero modes are counted and skipped, never shown as the first mode); convergence (first frequency on a second, finer mesh moves under 2%, else warn) |
| Buckling       | mesh; solver; equilibrium of the reference load; convergence of the first factor; a warning when no positive factor is found (the load would have to reverse to buckle the part)                                                                                                                                  |
| Thermal        | mesh; solver; `heatBalance` (heat in = heat out within 0.1%, from RFL at fixed-temperature nodes plus the flux and convection totals, the thermal analogue of equilibrium); convergence of the peak temperature                                                                                                   |
| Thermal stress | Thermal's checks for the first run, static's for the second                                                                                                                                                                                                                                                       |

### Plots, report and MCP

- **Plots.** New entries in `RESULT_FIELD_PRESENTATION`: mode shape (one plot per mode, titled with
  its frequency: "Mode 1, 142 Hz"), buckling shape ("Mode 1, factor 3.2"), temperature, heat flux.
  `plotModel` already takes the field's presentation, so a mode shape is a displacement-like field
  with `unit: "relative"`, deformed by the mode, animated as an oscillation rather than a ramp.
- **Report.** `REPORT_SECTIONS[type]` adds a table (modes with frequency and participation; factors
  with the critical load per load item; temperatures and the heat per boundary) and the same
  pictures the app draws.
- **MCP.** No new tools. `study_apply`, `study_run`, `results_summary`, `results_probe`,
  `results_render` and `study_sweep` carry every type; their descriptions come from the catalog, and
  `formatSummary` dispatches through `SUMMARY_TEXT`. The skill reference
  (`packages/mcp/src/skill/loadpath-fea.md`) gets one paragraph per type: when to use it and what
  its verdict means.

### Guard against scattered switches

`test/no-kind-switch.test.ts` (with W4-lint's `P-no-kind-switch`) fails when `apps/` or `packages/`
compare an analysis type outside the table files: `case "modal"`, `type === "thermal"`,
`.analysis.type ==` and the like. Allowed files: `analysis.ts`, `results.ts`, `analysis-kinds.ts` (study and web), `steps.ts`,
`kinds.ts`, `analysis-sections.ts` and `analysis-text.ts`. A type-level
test adds a sixth type in a `// @ts-expect-error` block and proves each table fails to compile
without it.

### Wave 0 acceptance

- `bun run bench` gives the same numbers, byte for byte, in `benchmarks/report.json`.
- `apps/web/test/contract.test.ts` passes unchanged (mock and server agree on static).
- Study files v1 and v2 open; saving writes v3 with `analysis: { type: "static", … }`.
- `study.set {"analysis": {"type": "modal"}}` then `study.run` fails with `AnalysisNotAvailable`;
  `study.check` lists it as an error problem with the fix.
- `study.set {"targetSafetyFactor": 2}` on a modal study fails with `InvalidCommand` naming the
  modal criteria.
- The no-kind-switch test and the type-level test pass.
- Every command and error in the catalog still decodes its examples.

## 5. Build waves

Each wave lists its agents; agents in one wave touch disjoint files and can run in parallel.
"Owns" means the agent may create and edit those files; anything else it needs is a request to the
owning wave. Every agent follows ARCHITECTURE's ground rules (`bun run fmt`, `bun run lint`,
`bun run typecheck`, `bun run test`; bug fixes test-first) and keeps `docs/ARCHITECTURE.md` true for its
part.

| Wave | What                                                                                      | Agents                           |
| ---- | ----------------------------------------------------------------------------------------- | -------------------------------- |
| 0    | Study-type abstraction                                                                    | 1                                |
| 1    | Switching blockers: re-import matching, error estimate, section clip and lists, speed     | 4                                |
| 2    | Assemblies: bodies and bonding, connectors, then contact                                  | 3 (contact after bodies)         |
| 3    | Frequency, buckling, thermal and thermal stress                                           | 3 (may start right after wave 0) |
| 4    | Fixtures and loads on one body                                                            | 2                                |
| 5    | Shells and beams                                                                          | 2                                |
| 6    | Results extras: components, strain, energy, free-body cuts, iso clipping, load path plot  | 2                                |
| 7    | Load cases, design studies, compare, convergence                                          | 2                                |
| 8    | Fatigue, orthotropic, topology                                                            | 3                                |
| 9    | Only if the PRD adds them: linear dynamics, transient thermal, cyclic symmetry, submodels | 1 each                           |

**Not scheduled here, in progress elsewhere:** Windows packaging, DOCX and PDF reports, the
material library and the "how Loadpath computes results" page, and robust import and meshing.
Waves 1 and 2 avoid their files: `packaging/`, `packages/report/` (except the per-type sections
table from wave 0), `packages/contracts/src/materials.ts` rows, and the mesher's failure and retry
paths in `mesh_step.py`. W2-bodies needs `common.py` and `import_step.py`; it coordinates with the
import-and-meshing work before editing them.

Common to every wave:

- **Agent parity.** Each feature is a command in `COMMAND_CATALOG` with examples that decode, has
  an MCP path (through `study_apply` or the results tools), a CLI path (`loadpath run` script
  lines), and at least one task in `evals/tasks/`.
- **Gallery.** Each new union (item kind, analysis type, plot, check id, verdict outcome) is added
  to `UNIONS` in `apps/web/src/gallery/coverage.ts`, and its states are added under
  `apps/web/src/gallery/areas/`, so `test/gallery-coverage.test.ts` enforces them.
- **Benchmarks.** New cases go in `benchmarks/cases/<id>/case.json` with a formula in
  `benchmarks/src/formulas.ts` citing the book. Pending cases use the existing
  `"status": "not-supported"`, `"requires"` form until their wave lands.
- **Demo tour.** Each wave adds one take, `scripts/demo-tour/<n>-<name>.json`, recorded with
  `node scripts/record-demo.ts --tour --only <name>`.

### Wave 0: study types (one agent)

- **Owns:** `packages/contracts/src/analysis.ts` (new), `results.ts`, `snapshot.ts`, `values.ts`,
  `units.ts`, `metrics.ts`, `errors.ts` (adds `AnalysisNotAvailable`);
  `packages/study/src/analysis-kinds.ts` (new), `model.ts`, `file.ts`, `verdict.ts`, `checks.ts`,
  `describe.ts`; `packages/solver-calculix/src/deck.ts`, `steps.ts` (new), `readers.ts`,
  `types.ts`; `apps/server/src/pipeline/kinds.ts` (new), `run.ts`, `summary.ts`;
  `packages/session-core/src/analysis.ts`; `packages/viewport/src/fields.ts`; the per-type table in
  `packages/report/src/sections.ts`; `packages/text/src`; `apps/web/src/lib/analysis-kinds.ts`
  (new) and the study tree's type row; `test/no-kind-switch.test.ts`. Also splits
  `packages/contracts/src/commands.ts` into `commands/<family>.ts` (support, load, mesh, study,
  results, connector, contact) with the same exports, so later agents never edit one file together.
- **Acceptance:** section 4's list.
- **Benchmarks:** none new; the suite must not move.
- **Gallery:** `AnalysisType` on the study tree's type row and the VerdictCard (`"static"`, and the
  four stubs in their "not available yet" state); `buckles` on the VerdictCard;
  `AnalysisNotAvailable` in the problems list.
- **Parity:** `study.set {analysis}`; `results.summary` carries `analysis`.
- **Demo:** none.

### Wave 1: switching blockers (four agents)

**W1-rematch (rank 3).** Owns `packages/study/src/rematch.ts`, `resolve.ts`,
`packages/session-core/src/files.ts` and the `geometry.import` handler, a new
`benchmarks/src/rematch.ts` suite, and the re-match review UI. `geometry.import` over a study with
a setup re-matches every target, as `study.open` does, and answers the `RematchReport`; ambiguous
targets stay `needs-confirmation` and `study.run` refuses until a person or agent confirms
(`selection.confirm {target, faces}`, new).

- Acceptance: re-importing the same file is an exact match for every target; a part with a hole
  moved, a fillet added and a wall thickened keeps every support and load; a deleted feature is
  `lost` with a fix naming what it was; no target silently moves to the wrong face (a test pairs
  look-alike faces).
- Benchmarks: a re-import suite of edited parts made by `examples/make_parts.py` (hole moved,
  fillet added, thickness changed, feature removed, faces reordered by the CAD export), reporting
  the match rate against O4's 90%, published in `REPORT.md`.
- Gallery: re-match states in the tree (matched, needs confirmation, lost) and the confirm panel.
- Parity: `geometry.import` reply carries the report; `selection.confirm`.
- Demo: `9-reimport.json`: change the bracket in CAD, re-import, setup kept, one load confirmed.

**W1-error (RS-7, rank 6's switch).** **Done** (2026-12-07). The error is computed from the
integration-point stresses, not read from ccx's `ERR` (a heuristic percentage, see
docs/RESULTS-METHOD.md); `static-step.ts` writes `S, NOE`. The probe has no `field` parameter: every
probe reply carries `error`. Benchmarks: the error at the hole edge on `plate-hole-kt` and the
whole-part peak on `plate-hole-kt-peak` (uniform mesh) must fall from 2.5 mm to 1.25 mm. Owns `ERR` output in `static-step.ts`, its block in
`readers.ts`, the error field in `apps/server/src/pipeline/fields.ts` and `fields.ts`, and the
convergence check in `summary.ts` (A-error). The error is the energy-norm estimate from recovered
stresses (Zienkiewicz and Zhu, _IJNME_ 24 (1987) 337–357, doi:10.1002/nme.1620240206; recovery by
superconvergent patches, _IJNME_ 33 (1992) 1331–1364, doi:10.1002/nme.1620330702). It is worded as
a relative indicator, never as a percentage error of the peak. Adds the averaged or element stress
switch on stress plots (`results.render {stress: "averaged" | "element"}`), using the element
values the solver already reads.

- Acceptance: the error plot renders and probes; its peak falls under refinement on
  `plate-hole-kt`; the convergence check names the region with the largest error; element stress
  at a hot spot is at least the averaged value; singular regions stay hatched in both.
- Benchmarks: an error probe on `plate-hole-kt` at two mesh sizes (must fall).
- Gallery: error legend; averaged and element states of the stress legend.
- Parity: `results.render {field: "error"}`, `results.probe {field: "error"}`, the stress switch.
- Demo: folded into `5-plots.json`.

**W1-results (RS-12, RS-13, rank 7).** Owns the viewport clipping code (app and
`packages/viewport/src/headless`), `results.list` in the session and the MCP results tool.
Section clipping by a plane (P-section), cut face filled from the volume field, the same in the
headless renderer (`view` gains `clip`). `results.list {target | path, fields, format}` returns a
table in JSON or CSV with units in the header.

- Acceptance: the cut face of `lame-cylinder` shows the Lamé gradient through the wall, and a path
  list across it matches Lamé within the stress tolerance; app and headless render agree under the
  existing parity test.
- Benchmarks: a path list on `lame-cylinder`.
- Gallery: clip panel states, list table.
- Parity: `view.set {clip}`, `results.render {clip}`, `results.list` (also `{section}`); Section
  through weakest spot and Section in this face's plane map to `view.set {clip: {through}}`.
- Demo: `10-section.json`.
- Results export (RS-18b): `results.export` writes an offline HTML viewer, a VTU file for
  ParaView or a GIF of the deformation. The viewer and the GIF are drawn from results.render's own
  plot models (legend ticks, notes, Max/Min callouts, colours), so they say what the app and a PNG
  say. Parity: the app's Export menu rows and the Results tab's Share group map to
  `results.export`; MCP sends it through `report_export { format, field }`; CLI `loadpath export`.
  Gallery: the export menu exporting the viewer, VTU saved, GIF failed.

**W1-speed (rank 5).** Owns `benchmarks/src/mesh-limit.ts` and a timings report, and
`packages/solver-calculix/src/capabilities.ts` (solver choice). Publishes per-stage timings at 50k,
200k and 500k elements for SPOOLES and PaStiX, then fixes the largest cost it finds. Changes to the
singularity re-solve budget go through W1-error's owner of `summary.ts` and `run.ts`; the bundle's
default ccx goes to the packaging work.

- Acceptance: a timings table in `REPORT.md`; the PRD's 200k-element target met or its gap stated
  with the stage that holds it.
- Benchmarks: the timings run is part of `bun run bench:timings`.
- Demo: none.

### Wave 2: assemblies (three agents; W2-contact after W2-bodies)

Item ids gain `connector` and `contact` kinds (`connector-1`, `contact-1`), added by W2-bodies to
`ITEM_KINDS` and the id pattern in one commit before the others start.

**W2-bodies (CN-1, CN-2, CN-3, MA-2).** Owns body groups in `packages/mesher-gmsh/python/common.py`
and `import_step.py` (after agreeing the change with the import-and-meshing work), face-pair
detection, `packages/study/src/features.ts` (body names `body1`…, by size, or by SolidCraft feature
name), `checks.ts` (`FreeBody` reads the connection graph), `commands/contact.ts`
(`contact.set {between, kind: "bonded" | "free", tolerance}`), `material.assign {target}` per body.
Touching bodies stay bonded by default; gaps under the tolerance are tied with `*TIE`; `free` stops
fragmenting the pair.

- Acceptance: the FreeBody fix points at `contact.set` instead of saying bodies cannot be bonded;
  equilibrium passes across ties; a bonded pair meshed at two sizes matches a single body;
  per-body materials appear in the report.
- Benchmarks: `split-bar-bonded` (axial-bar answer), `cantilever-tied-incompatible`
  (cantilever answer), `bimetal-bar` (rule of mixtures).
- Gallery: contact rows (bonded, free, auto-detected, gap too large), body material rows.
- Demo: `11-assembly.json`: a two-part bracket, steel and aluminium, bonded.

**W2-connect (CN-7, CN-9 to CN-13).** Owns `commands/connector.ts`,
`packages/solver-calculix/src/connectors.ts` (new), the ConnectorPanel and the connectors folder.
Springs, rigid links and linkage rods between any two face sets; bolts (no pretension), pins and
bearing connectors between bodies.

- Acceptance: the series-spring answer is exact; a rigid link carries moment; a linkage rod
  carries only axial force; bolt axial and shear forces and pin shear appear per connector in the
  summary, like reactions; a bolt between two free plates is the only load path and equilibrium
  passes.
- Benchmarks: `bar-spring-series`, `two-cantilevers-rigid-link`, `two-bar-truss-rods`,
  `bolted-lap-joint`, `clevis-pin` (statics).
- Gallery: one panel per connector kind, glyphs, the connector force table.
- Parity: `connector.add {kind, from, to, …}`.
- Demo: `12-bolts.json`.

**W2-contact (CN-4, CN-5, CN-6, CN-8; H9).** Owns `packages/solver-calculix/src/contact.ts` (new),
the contact members of `commands/contact.ts` (`kind: "contact"` with `friction`, `kind:
"shrinkFit"`, `wall.add {plane}`, `connector.add {kind: "bolt", preload}`), the contact check and
the contact-pressure field. Starts when W2-bodies has landed.

The formulation is CalculiX's surface-to-surface penalty contact: `*CONTACT PAIR,
TYPE=SURFACE TO SURFACE, SMALL SLIDING` with `*SURFACE INTERACTION` and `*SURFACE BEHAVIOR,
PRESSURE-OVERCLOSURE=LINEAR` (a penalty slope) and optional `*FRICTION`; shrink fits through
`ADJUST=` and the initial overclosure; the rigid wall as a contact pair against a fixed rigid
surface; bolt preload by `*PRE-TENSION SECTION` in a first step, held in a second. Background on the
method: penalty and augmented-Lagrangian treatments (Simo and Laursen, _Computers and Structures_
42 (1992) 97–116, doi:10.1016/0045-7949(92)90540-G) and segment-to-segment (mortar) schemes (Puso
and Laursen, _CMAME_ 193 (2004), doi:10.1016/j.cma.2003.10.010), which CalculiX's `TYPE=MORTAR`
also offers. Geometry stays small-deformation (no `NLGEOM`): only contact is nonlinear, which keeps
plasticity and large deformation outside, as the PRD says.

**The convergence story.** A contact study is solved in increments, and the quality block must
show that the answer converged and the contact behaved, or refuse:

- **Increments and residuals.** The ccx log is parsed per increment (the adapter's `log.ts` grows a
  contact reader): increments taken, cut-backs, final force residual. A step that ends without
  convergence is `SolverFailed` with a fix (refine the contact faces, start from bonded, check for
  initial gaps), never numbers.
- **Penalty stiffness.** Chosen per pair from the softer side's E and the local element size, and
  reported. The `contact` check fails when the largest penetration exceeds 1% of the local element
  size (a soft penalty gives a wrong answer that still converges) and warns above 0.1%.
- **Equilibrium.** The existing 0.1% force and moment check runs on the converged state, with
  contact forces counted as internal.
- **Chatter.** Pairs whose open or closed status flips in the last increments warn, naming the
  pair in place words.
- **Unheld bodies.** A body held only through contact is singular before contact closes. Loadpath
  adds weak springs to ground (stiffness 1e-6 of the body's own), says so in a note, and the check
  fails if those springs carry more than 0.1% of the load.
- **Refinement.** The singularity re-solve also covers contact edges, where peaks grow with
  refinement just like sharp corners.

- Acceptance: frictionless Hertz contact of a sphere on a block matches peak pressure and contact
  radius; a shrink fit matches Lamé's interface pressure; a bolt preload is held after the second
  step; every converged case passes equilibrium; a non-converging case is refused with its fix.
- Benchmarks: `hertz-sphere-flat` (Johnson, _Contact Mechanics_, 1985), `shrink-fit-lame`
  (Timoshenko, _Strength of Materials_ II), `block-on-wall` (statics), `preloaded-bolt` (bolt
  force equals the preload when unloaded).
- Gallery: contact panel (frictionless, friction, shrink fit), contact check states (pass, too much
  penetration, chatter, not converged), contact pressure legend, increments progress in RunControl.
- Parity: `contact.set {kind: "contact", friction}`, `wall.add`, `connector.add {kind: "bolt",
preload}`, `results.render {field: "contactPressure"}`.
- Demo: `13-contact.json`: two plates bolted with preload, opening under load.

### Wave 3: frequency, buckling, thermal and thermal stress (three agents)

Each agent fills its wave 0 stub and owns only its own new files:
`packages/contracts/src/analysis/<type>.ts`, `packages/study/src/analysis/<type>.ts`,
`packages/solver-calculix/src/steps/<kind>.ts`, `apps/server/src/pipeline/kinds/<type>.ts`,
`packages/report/src/sections/<type>.ts`, `packages/text/src/summary/<type>.ts`,
`apps/web/src/components/results/<Type>*.tsx`, plus its one line in each table. These files do not
overlap waves 1 and 2, so a free agent may start here as soon as wave 0 lands.

**W3-modal (ST-2; also LD-9 and LD-10, because masses matter here).** `*FREQUENCY, STORAGE=YES`;
readers for the EIGENVALUE OUTPUT, PARTICIPATION FACTORS and EFFECTIVE MODAL MASS blocks of `.dat`
and the per-mode `DISP` blocks of `.frd` (mode number and value from each block's header,
cross-checked against `.dat`: a mismatch is `ResultsUnreadable`). Remote and distributed mass as
loads (`load.add kind: "mass"`), which also add weight under gravity in a static study.

- Acceptance: a free-free beam reports 6 rigid modes and skips them; a held cantilever's first
  mode is within 2% of Blevins; asking for 50 modes in a range with 3 says so (`modesFound` warns);
  `--assert "f1>=100"` works in the CLI; a sweep table has an `f1` column.
- Benchmarks: flip `cantilever-natural-frequency` to supported; add `cantilever-tip-mass`
  (Rayleigh with the tip mass), `free-free-beam` and `ss-plate-modes` (Blevins, _Formulas for
  Natural Frequency and Mode Shape_); NAFEMS FV52 if licensing allows.
- Gallery: ModesTable (one, six, rigid modes skipped, fewer found), mode-shape legend, VerdictCard
  holds, fails (below target) and fails (inside a band).
- Parity: `study.set {analysis: {type: "modal", modes, range}}`, `study.set {minFrequency,
avoid}`, `load.add {kind: "mass"}`, `results.render {field: "modeShape", mode}`.
- Demo: `14-modal.json`: switch the bracket to Frequency, set a 100 Hz target, run, animate mode 1,
  stiffen the tab, rerun.

**W3-buckling (ST-3).** `*BUCKLE` with the static loads as the reference; reader for BUCKLING
FACTOR OUTPUT and per-mode shapes; the preload's stress for the yield-before-buckling note.

- Acceptance: Euler column within 2% for pinned-pinned and fixed-free; negative-only factors give
  the "load would have to reverse" warning; the yield-first note appears on a stocky column;
  `criticalLoads` quote each load in its own unit.
- Benchmarks: flip `euler-buckling`; add `euler-fixed-free` and `plate-buckling-ss` (Timoshenko and
  Gere, _Theory of Elastic Stability_, k = 4 for the simply supported plate).
- Gallery: FactorsTable, VerdictCard `buckles`, the yield-first note.
- Parity: `study.set {analysis: {type: "buckling", modes}}`, `study.set {minLoadFactor}`,
  `results.render {field: "bucklingShape", mode}`.
- Demo: `15-buckling.json`: a thin column buckles at 0.6×; thicken it; it holds at 2.4×.

**W3-thermal (ST-4, ST-6, LD-11, LD-12, MA-4, MA-5).** New item kind `thermal` (`thermal.add`:
temperature, convection, heat flux, heat power, radiation) with its own counter and id prefix;
thermal property columns for library materials (the rows themselves belong to the material-library
work); temperature load in static (`load.add {kind: "temperature", value}`, uniform). Thermal
stress runs the heat step, then the static step with `*TEMPERATURE, FILE=` on the same mesh.

- Acceptance: heat balance within 0.1% on every case; a free bar under a uniform temperature has
  zero stress and δ = αΔTL; with fixed ends σ = −EαΔT; temperatures are entered and shown in the
  user's unit; radiation uses absolute temperature.
- Benchmarks: `plane-wall-conduction`, `fin-convection` (Incropera), `bar-fixed-ends-thermal`,
  `cylinder-radial-gradient` (Timoshenko and Goodier); NAFEMS LE11 if licensing allows.
- Gallery: thermal item panels, temperature and heat-flux legends, VerdictCard for thermal and
  thermal stress, heatBalance states.
- Parity: `thermal.add`, `study.set {analysis: {type: "thermal" | "thermalStress"}}`,
  `study.set {maxTemperature}`, `load.add {kind: "temperature"}`.
- Demo: `16-thermal.json`: a heat sink with a heat power and convection, then thermal stress.
- Built 2026-12-10 with transient thermal (ST-5): see RESULTS-METHOD "Temperatures", "Temperatures
  over time" and "Thermal stress". Not yet: convection worked out from the air (spec 04
  correlations; `air` is refused with the textbook range of h), heat-flux singularity exclusion,
  the thermal share of a temperature load (spec 06), the time slider, and NAFEMS LE11, which needs a
  prescribed temperature field.

### Wave 4: fixtures and loads on one body (two agents)

**W4-fixtures (FX-4, FX-5, FX-6, FX-8, FX-9).** Owns `commands/support.ts`,
`packages/solver-calculix/src/constraints.ts`, `packages/study/src/support-geometry.ts`,
`kinematics.ts`, the FixturePanel. New support kinds: `symmetry` (planar, checked to cut the part),
`components` (X, Y, Z or radial, circumferential, axial, each fixed or a prescribed value),
`elastic` (foundation modulus), `bearing` (rigid or with stiffnesses).

- Acceptance: the rigid-body check counts each new kind correctly (an elastic support alone holds
  a part; a bearing fixture leaves rotation about its axis free); a prescribed displacement's
  reaction appears in the summary; `SUPPORT_UI` has every kind.
- Benchmarks: `quarter-plate-hole` (symmetry; Peterson), `bar-imposed-displacement`,
  `beam-elastic-foundation` (Hetényi), `shaft-two-bearings` (statics).
- Gallery: FixturePanel per new kind, glyphs, UnderConstrained messages for each.
- Demo: `17-fixtures.json`.

**W4-loads (LD-2, LD-5, LD-7, LD-8; RS-9).** Owns `commands/load.ts`,
`packages/solver-calculix/src/loads.ts`, the LoadPanel, reaction moments and the moment-balance
check (A-moments). Torque on a face, centrifugal (axis and speed), remote load with a moment and a
`rigid` or `deformable` behaviour, remote displacement.

- Acceptance: force and moment balance pass with torques and remote moments; root moment of
  `cantilever-end-load` equals F·L; a rotating disc matches the closed form; `SuspiciousMagnitude`
  covers speed (a rim speed above 1 km/s is a unit mistake).
- Benchmarks: `shaft-torque`, `rotating-disc` (Timoshenko and Goodier), `curved-beam-end-moment`
  (Winkler; A-bench pick 5).
- Gallery: LoadPanel per new kind, moment rows in the reactions table.
- Demo: `18-loads.json`.

### Wave 5: shells and beams (two agents)

**W5-shells (SB-1, SB-2, SB-3, CN-14, CN-15).** Owns surface import, a shell path in the mesher,
`packages/solver-calculix/src/shells.ts`, `commands/shell.ts` (`shell.define {target,
thickness}`), shell result surfaces (top, middle, bottom). SolidCraft sheet metal sends its
mid-surface (an item for the SolidCraft partnership in the PRD's open questions).

- Acceptance: S6 and S8R both run; top and bottom stresses differ in sign under bending;
  shell-solid ties pass equilibrium; symmetry on a shell edge holds the right rotations.
- Benchmarks: `scordelis-lo-roof` and `pinched-cylinder` (MacNeal and Harder, _Finite Elements in
  Analysis and Design_ 1 (1985) 3–20, doi:10.1016/0168-874X(85)90003-4), `ss-plate-shell`
  (Timoshenko and Woinowsky-Krieger).
- Gallery: thickness panel, top and bottom toggle, edge weld and spot weld panels.
- Demo: `19-sheet-metal.json`.

**W5-beams (SB-5, SB-6, SB-7).** Owns curve import, 1D meshing,
`packages/solver-calculix/src/beams.ts`, `commands/beam.ts` (`beam.define {target, section,
orientation}`), beam diagrams in the app and the report.

- Acceptance: cantilever and portal frame within 2%; diagrams balance; extreme-fibre stresses
  match M·c/I.
- Benchmarks: `beam-cantilever-b32`, `portal-frame` (Roark).
- Gallery: section picker, beam diagrams, joint markers.
- Demo: `20-frame.json`.

### Wave 6: results extras (two agents)

**W6-fields (RS-2 to RS-6, MS-5).** Owns output requests in `static-step.ts`, the E and ENER
blocks in `readers.ts`, and the new entries in `fields.ts`. Stress components, principal,
intensity, strain, strain energy density and mesh quality as plots, probes and render fields.

- Acceptance: each field renders and probes; Clapeyron's identity (total strain energy = F·δ/2)
  holds on `cantilever-end-load` within 0.1%; component and principal fields respect the trusted
  mask.
- Benchmarks: probes on existing cases (radial and hoop on `lame-cylinder`, strain on `axial-bar`,
  energy on `cantilever-end-load`).
- Gallery: a legend for every new plot.
- Demo: extends `5-plots.json`.

**W6-cut (RS-10, RS-14, RS-16).** Owns `results.cut {plane}` (free-body forces through
`*SECTION PRINT`), iso surfaces (app and headless), and the load path plot from strain energy
density.

- Acceptance: a cut through a cantilever returns shear F and moment F·(L − x) within 1%; an iso
  surface's value equals its level.
- Benchmarks: cut probes on `cantilever-end-load`.
- Gallery: cut panel, iso states, load path legend.
- Demo: `21-free-body.json`.

### Wave 7: load cases and design studies (two agents)

**W7-cases (LC-1, LC-2).** Owns `commands/loadcase.ts` (`loadcase.add {name, loads}`,
`loadcase.combine {name, formula}`), multi-step decks, case results in the snapshot, and the
verdict over the worst case ("Fails in Wind + Snow: safety factor 1.6 against 2").

- Acceptance: each primary case equals its loads solved alone; a combination equals the combined
  loads solved directly within 0.1%; the singularity check runs per case; contact studies refuse
  combinations (superposition does not hold) with a fix.
- Benchmarks: `cantilever-two-cases`.
- Gallery: load case tree, case switcher, worst-case verdict.
- Demo: `22-load-cases.json`.

**W7-design (ST-8, ST-9, RS-15, RS-19, MS-6).** Owns `study.sweep` over SolidCraft parameters and
several parameters, `study.optimize {variables, constraints, goal}` (bounded grid, then direct
search; the PRD's sweep limit applies to every run), compare (N3), run history of a metric, and
H1's user-chosen convergence loop (A-converge, using W1-error's estimate to place refinement).

- Compare of the last two runs is built (results.compare, `compare` on results.render and
  view.set, the app's Compare with previous run; ARCHITECTURE "Comparing two runs"). Left for
  W7-design: comparing any two sweep rows or kept runs, not only the last two.
- Acceptance: the optimiser finds the closed-form optimum of a sized cantilever within one grid
  step; a refused run is never the optimum; compare shares one legend range; H1 converges
  `plate-hole-kt` from a coarse mesh without chasing singular corners.
- Benchmarks: `cantilever-min-mass`; H1 on `plate-hole-kt`.
- Gallery: design table and chart, compare view, convergence chart.
- Demo: `23-design-study.json` (PRD scenario 2, with SolidCraft).

### Wave 8: fatigue, orthotropic, topology (three agents)

**W8-fatigue (ST-7, MA-6).** Owns `packages/study/src/fatigue/` (S-N curves, Goodman and Gerber,
Miner over load cases) as a sixth analysis type reading a static study's results. Verdict: "Holds:
2.1 million cycles, above the 1 million target."

- Acceptance: fully reversed bar matches Basquin; a mean stress applies Goodman; damage sums over
  load cases; singular regions are excluded.
- Benchmarks: `bar-fully-reversed`, `bar-mean-stress` (Budynas and Nisbett, _Shigley's_).
- Demo: `24-fatigue.json`.
- Built (2026-12-10): fatigue is its own study type over the static pipeline (fatigue study
  carries the static setup, so a copy of a static study as Fatigue is the static run it reads).
  Without load cases, a spectrum is blocks of the one load state scaled, summed by Miner's rule.
  Cases `fatigue-reversed-specimen`, `fatigue-goodman-mean-stress`, `fatigue-miner-spectrum`
  and `fatigue-handbook-mean-stress` pass; evals `bracket-fatigue-million` and
  `trap-no-fatigue-data`. Not yet: load cases, notch sensitivity, welds, the demo.

**W8-ortho (MA-3, SB-4).** Owns orthotropic input (`material.assign {custom: {E1, E2, E3, nu12, …,
orientation}}`), `*ORIENTATION` writing, printed-part layer direction from the build axis, and
composite shell layups after W5-shells.

- Acceptance: off-axis tension matches E(θ); the printed-part note gives way to a real
  orthotropic result when layer data exist.
- Benchmarks: `orthotropic-off-axis`, `laminate-bending` (Jones, _Mechanics of Composite
  Materials_).
- Demo: `25-printed-part.json` (PRD scenario 3).

**W8-topology (ST-10).** Owns `packages/study/src/topology/` and the server loop: SIMP with a
density filter (Sigmund, _Struct. Multidisc. Optim._ 21 (2001) 120–127, doi:10.1007/s001580050176),
per-element-set stiffness written each iteration, strain energy read back; goals (stiffness for a
mass fraction, minimum mass under a stress or displacement limit); supports and loads always kept.
The result is a density field and a smoothed surface for SolidCraft to rebuild from, and the
verdict re-runs a static study on it before it says anything.

- Acceptance: MBB beam compliance falls monotonically and the mass target is met within 1%;
  preserved faces keep full density; the follow-up static run's quality block is shown.
- Benchmarks: `mbb-beam` (compliance trend, not a value).
- Demo: `26-topology.json`.

### Wave 9: only if the PRD adds them

Linear dynamics (ST-13 to ST-16) on W3-modal; for random vibration, Miles' single-mode estimate is
the first check (Miles, _J. Aeronautical Sciences_ 21 (1954) 753–762, doi:10.2514/8.3199).
Transient thermal (ST-5) on W3-thermal; cyclic symmetry (FX-7); submodeling (ST-18); 2D
simplification (ST-19); stress linearisation (ST-17, no code checks). One agent each, in that
order of value.

### Wave A: agent trust (two agents, alongside wave 1)

Not a SolidWorks feature: what makes an agent-run study trustworthy. The rule stays that the
language model proposes setup and deterministic code builds, checks and solves; no learned model
sits between the user and a number (neural surrogates fail on unseen shapes and at stress
concentrations, where the verdict comes from).

- **WA-intent: the setup matches the request.** A study can mesh, solve and pass every check while
  modelling the wrong thing (Ma et al., arXiv:2605.09360). `study.check` gains an intent summary:
  the setup restated in plain words (what is held, what is loaded, which way, how hard, which
  material and target), each item tied to the command that set it. An agent passes the request's
  facts as `expect` (loads, directions, magnitudes, held regions, material, target) and the check
  reports every mismatch as a problem before the run. Units and directions are compared after
  parsing, never as text.
  - Acceptance: a corpus of deliberately wrong setups (load on the wrong hole, sign flipped,
    N vs kN, wrong material, held face swapped, pressure vs force) is each caught with a
    specific problem; every correct setup in the evals passes with none.
- **WA-evals: the agent benchmark.** Extend `evals/` from 9 tasks to a graded set in the
  FEABench style (arXiv:2504.06260): plain-English requests across the study types that exist,
  including trap tasks (an under-held part, a singular corner, an impossible target, an ambiguous
  face). Each task is graded on the final study and verdict, not the transcript, and reports
  tool calls and solve time (SimulCost, arXiv:2603.20253). Agents are run by a Claude Code
  subagent or another CLI through `loadpath mcp`; the harness never calls a model API itself.
  - Acceptance: a scripted runner passes every task in CI; a published table of agent results
    per task in `evals/REPORT.md`, regenerated by one command.

### Wave B: review and the CAD link (after wave 1; ideas from SolidCraft, ideas only)

Agents' setups shown before they apply, review notes tied to geometry, a record of the tools
behind each number, and the live CAD link. Each idea came from reading SolidCraft's own code;
none of its code or brand is copied.

**WB-propose.** `study.apply {propose: true}` returns a proposal id and the snapshot version; the
app draws the proposed fixtures and loads as ghosts with the WA-intent summary beside them.
`proposal.accept` and `proposal.reject {reason}` are human-only (enforced like `agents.pause`);
accept is refused with `ProposalStale` once the snapshot has moved, and any other setup change
drops the proposal. MCP `study_apply` gains `propose` and waits for the answer like a job.

- Acceptance: a proposal changes no history and no undo stack; accept applies exactly the
  commands shown; a stale accept is refused; an agent cannot accept.
- **Done** (2026-12-07). See ARCHITECTURE.md "Proposals (WB-propose)". Tests:
  `apps/server/test/proposals.test.ts` (no history or undo change, exactly the commands shown,
  stale accept refused, agents refused, the reason kept), `packages/mcp/test/proposals.test.ts`
  (waits, still waiting, attaches, reason reaches the agent, no tool sends a human-only
  command), the proposal steps in `apps/web/test/model-check.ts`, `contract.test.ts` and
  `agent-parity.test.ts`, and the `proposal-*` and `viewport-proposal` gallery entries.

**WB-markups.** Review notes beside the study (`<study>.loadpath.markups.json`), never in the
study file or its history: `markup.add {text, on}` (a selector, item, `"weakest"` or a point),
`markup.list`, `markup.reply`, `markup.resolve`, `markup.reject {reason}`, `markup.reopen`.
Anchors re-match with `rematch.ts`; a note on a result spot goes stale with its run. Pins in the
viewport, one MCP tool, and open notes in the report.

- Acceptance: a note on a hole survives a re-import that moves the hole; a deleted feature's
  note reads `gone`; resolving needs a reason only for reject.
- **Done** (2026-12-07). See ARCHITECTURE.md "Review notes". Tests:
  `apps/server/test/markups.test.ts` (moved hole, gone notes, reject reason, kept out of history
  and undo, the file beside the study), `packages/study/test/markups.test.ts`,
  `packages/mcp/test/markups.test.ts`, `apps/web/test/review-notes.test.ts`, and the markup steps
  in `apps/web/test/contract.test.ts` and `agent-parity.test.ts`.

**WB-toolchain.** `run.toolchain` on `ResultSummary` and in the report: Loadpath, ccx version,
linear solver, Gmsh and OCC versions, element type, resolved mesh size. The last stamp is kept
with the study, so a rerun on another toolchain says what changed and by how much.

- Acceptance: every run carries the stamp; a rerun with the other linear solver names the
  difference in the trusted peak.
- **Done** (2026-12-07). See ARCHITECTURE.md "Results and quality" (toolchain stamp). Tests:
  `apps/server/test/toolchain.test.ts` (a PaStiX run, saved, reopened on the SPOOLES-only ccx
  and rerun names the switch and the peak), `packages/contracts/test/toolchain.test.ts`,
  `packages/solver-calculix/test/version.test.ts`, the versions in
  `packages/mesher-gmsh/test/mesher.test.ts`, and the toolchain lines in
  `packages/text/test/summary-text.test.ts` and `packages/report/test/report.test.ts`.

**WB-report.** `diagnostics.report {what, include}` gathers the toolchain stamp, the failing
command and error, and the mesher and solver log tails with home paths removed; the STEP file
only with consent. It opens a pre-filled GitHub issue for the person to file. The agent never
files it.

- Acceptance: no home path or user name in the draft; the STEP file is left out unless asked.
- **Done** (2026-12-07). See ARCHITECTURE.md "Draft issues (WB-report)". Tests:
  `packages/session-core/test/redact.test.ts`, `packages/session-core/test/diagnostics.test.ts`
  (failing command, log tail, toolchain, nothing private in body or link, STEP only when asked,
  long drafts to a file), `packages/mcp/test/issue-draft.test.ts` and the `report-issue` cases
  in `apps/cli/test/cli.test.ts`.

**WB-python.** A `loadpath` Python package generated from `COMMAND_CATALOG` and the value
schemas, driving `loadpath mcp` or `loadpath serve`; tables come back as pandas frames. Measured
in the WA-evals harness against plain MCP (tool calls, wall time) before it is promoted.

- Acceptance: generated, never hand-written; a catalog change that isn't regenerated fails a
  test; the eval comparison is published in `evals/REPORT.md`.

**WB-cadlink (M12, O4).** A SolidCraft control client in `session-core`: subscribe to its change
feed, skip in-progress drag lines, act only when features were created, changed or deleted.
Re-export the STEP, re-import through W1-rematch, and rerun only when every target matched and
`study.set {autoRerun}` is on; a target that needs confirmation stops the rerun and says so.
History names the cause ("SolidCraft changed Fillet-3").

- Acceptance: a drag triggers one rerun, at its end; a change to a feature that doesn't touch the
  part's shape triggers none; SolidCraft not running is `SolidCraftUnavailable`, not a hang.
- Status: the file side is built. The session watches the part's STEP file, waits for a finished
  write, and offers `study.run { reimport: true }` or does it on its own (`study.follow
{ autoRerun }`, kept beside the study rather than in `study.set`); a target that does not
  re-match stops the run with its fix. Each run's verdict diff ("Safety factor 2.40 → 1.90
  (target 2): now fails. …") goes to the app, agents and the report (ARCHITECTURE.md, "The study
  keeps up with the design"). The SolidCraft change feed, drag lines and feature-named history are
  still to do.

**WB-motion (after W4-loads and W7-cases).** `load.import {file, instant, hold}` reads a
SolidCraft motion load case: each interface's wrench mapped to faces by its face names, one
interface held, the rest as remote loads with moments, acceleration as a body load, one load case
per peak instant. The held reaction must match the imported wrench within the equilibrium
tolerance; an unbalanced import is refused.

- Acceptance: a load case from a test fixture reproduces its reaction; an unbalanced one is
  refused with the residual.

**SU-direction (setup must-have 1).** A force, bearing or remote load can point normal to flat
faces (into the part unless reversed) or along a hole's axis or the straight edge two faces meet
at (`{"normal": selector}`, `{"along": selector}`, `reverse`). The faces are kept as the load's
`reference` target, re-matched on re-import like its own target, and the vector is worked out
from them each time, so the load follows a face that tilts. A curved face for "normal" and a flat
face for "along" are refused (`DirectionNotPlanar`, `DirectionNoAxis`, each with its fix), by
`load.add` and, for a study file or a re-import, by `study.check` before `study.run`. The load
panel offers Normal and Along, chosen by clicking a face, a hole or near an edge, and says the
result in place words ("normal to the top of the base, into the part, which is −Z (down)"), as
the intent summary does. FX-5 per-direction fixtures take the same direction type.

- **Done** (2026-12-07). Tests: `packages/study/test/direction.test.ts`, the two direction cases
  in `apps/server/test/run-check-agree.test.ts`, `apps/web/test/direction.test.ts` (the panel's
  arrow is the session's; a click picks the face, hole or edge), the reference cases in the
  draft-versus-proposal block of `agent-parity.test.ts`, the `personPicksDirection` step in
  `apps/web/test/model-check.ts`, and the `pm-load-direction-*` gallery entries.

**SU-preview (setup must-have 2).** The open fixture, load or mesh-control panel draws its
draft on the part before OK, in the selection colour, with the positive direction showing and the
committed glyph of the item being edited hidden. The draft is the command the panel's OK sends
(`apps/web/src/lib/draft-preview.ts`), kept on the editor's UI mode only, so nothing reaches the
session until OK. Mesh controls are drawn too, committed or not (`RefineGlyphs`: a tint on refined
faces, a ball's outline). Agents see the same picture by proposing the command
(`study.apply {propose: true}`); no new command.

- **Done** (2026-12-07). Tests: `apps/web/test/draft-preview.test.ts` (each panel's draft equals
  the item OK makes; an edited item's glyph hidden; the draft dropped with its editor), the
  `personDrafts` and `personCancels` steps in `apps/web/test/model-check.ts`, the draft-versus-
  proposal case in `agent-parity.test.ts`, and the `viewport-draft-*` and `viewport-refine`
  gallery entries.

**SU-motion (setup must-have 4).** Hovering or focusing the `UnderConstrained` problem row (setup
guide, Run control problems) shows how the part would move: a see-through ghost of the part slid
along each free direction or swung about each free axis, with an arrow or an arc, moving only
while shown and still under reduced motion (`viewport/FreeMotionGhost.tsx`). `Problem.motions`
carries each motion's `vector` and a turn's `through` point; the poses, arcs and the phrase
("Free to slide along X and turn about Z.") come from one module, `@loadpath/viewport`
`free-motion.ts`, which the problem row's words, the app and the headless renderer share.
Agents get the same picture from `results.render {field: "setup"}`, its sentence in
`annotations.notes` and the key; no new command.

- **Done** (2026-12-07). Tests: `packages/study/test/checks.test.ts` (motions carry vector and
  axis point), `packages/viewport/test/free-motion.test.ts`, the free-motion case in
  `packages/viewport/test/headless/render.test.ts`, the shared phrase in
  `apps/web/test/problems.test.ts`, the hover-versus-check case in `agent-parity.test.ts`, and
  the `viewport-free-slide`, `viewport-free-turn`, `viewport-free-slides-and-turn` and
  `under-constrained-turn` gallery entries.

## Sources

Edition tiers and capability lists (paraphrased; read 2026-12-03):

- [Hawk Ridge Systems, Simulation product matrix (PDF, 2023)](https://acquisti.iaps.inaf.it/docs/Solidworks-Simulation-Product-Matrix-638424054369880480.pdf)
- [Javelin, simulation package comparison](https://www.javelin-tech.com/blog/2019/07/solidworks-simulation-package-comparison/)
- [SolidWorks Simulation product page](https://www.solidworks.com/product/solidworks-simulation)
- Public help: [connectors summary](https://help.solidworks.com/2026/English/SolidWorks/cworks/c_Summary_Connectors.htm),
  [fixtures](https://help.solidworks.com/2020/english/SolidWorks/cworks/c_fixtures.htm),
  [bearing fixture](https://help.solidworks.com/2017/English/SolidWorks/cworks/HIDD_BEARING_FIXTURE.htm),
  [structural loads](https://help.solidworks.com/2020/English/SolidWorks/cworks/c_Structural_Loads.htm),
  [remote load](https://help.solidworks.com/2020/english/SolidWorks/cworks/IDC_HELP_REMOTE_LOAD.htm),
  [contact types](https://help.solidworks.com/2017/english/solidworks/cworks/id_help_contact_pair.htm),
  [stress components](https://help.solidworks.com/2019/english/solidworks/cworks/c_Stress_Components.htm),
  [result tools](https://help.solidworks.com/2018/English/SolidWorks/cworks/c_Simulation_Toolbar_-_Result_Tools.htm),
  [load case manager](https://help.solidworks.com/2024/English/SolidWorks/Cworks/HIDD_LOAD_CASE_MANAGER.htm),
  [topology goals and constraints](https://help.solidworks.com/2020/English/SolidWorks/cworks/hidd_goals_constraints.htm),
  [dynamic loads and result options](https://help.solidworks.com/2022/English/SolidWorks/cworks/c_Loads_and_Result_Options_for_Dynamic_Analysis.htm)
- [GoEngineer, connectors primer](https://www.goengineer.com/en-us/blog/solidworks-simulation-connectors-a-primer) and
  [symmetry](https://www.goengineer.com/blog/using-symmetry-solidworks-simulation-studies)
- [Release notes, mesher performance (2017)](https://help.solidworks.com/2017/English/WhatsNew/c_Performance_Improvements.htm)

Solver: CalculiX 2.24 source (paths above) and the [CalculiX 2.24 manual](https://www.dhondt.de/ccx_2.24.pdf).

Earlier Loadpath studies this plan builds on: [ansys-mechanical.md](exemplars/ansys-mechanical.md)
(A-error, A-moments, A-remote, A-converge, A-bench) and [free-fea-tools.md](exemplars/free-fea-tools.md).
