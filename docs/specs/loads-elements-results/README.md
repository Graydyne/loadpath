# Loads, fixtures, shells and beams, results tools, speed, installers and materials

Implementation specs for the PARITY rows in waves 1, 4, 5 and the installer and material work
of PRD O5. Each spec has the same 13 sections: goal and user story, legacy vs Loadpath route,
contracts, study file, mesher, solver deck, results and trust, UI, verification, tests, files
owned, dependencies and effort, open questions.

Sibling folders: [`../assemblies/`](../assemblies/README.md) (bodies, contact, connectors) and
[`../study-types/`](../study-types/README.md) (modal, buckling, thermal, fatigue). The interfaces
between the three are listed under "Coordination" below; both other READMEs name the same ones.

Effort: **S** about 2 to 3 agent-days, **M** about a week, **L** two to three weeks.

## Index

| Spec                                                                          | PARITY           | What it adds                                                                                                           | Effort |
| ----------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| [00 Kind registries](00-prep-kind-registries.md)                              | (enabler)        | One file per kind in every layer, every planned kind and code declared once, deck parts, MCP trim                      | M      |
| [01 Reaction moments](01-reaction-moments.md)                                 | RS-9             | Moment per fixture about its faces' centroid                                                                           | S      |
| [02 Torque](02-torque.md)                                                     | LD-2             | Torque with the axis taken from a hole or round face                                                                   | S      |
| [03 Centrifugal](03-centrifugal.md)                                           | LD-5             | Spin load, axis found from the part, rpm/rad/s slip check                                                              | S      |
| [04 Remote moment, rigid, remote displacement](04-remote-moment-and-rigid.md) | LD-7, LD-8       | Moment on remote loads, rigid connection (linear spider), remote support with set motion                               | M      |
| [05 Remote mass](05-remote-mass.md)                                           | LD-9             | Point mass on faces; weight under every body load                                                                      | S      |
| [06 Fixtures in chosen directions](06-per-direction-fixtures.md)              | FX-5             | Hold x/y/z, radial/circumferential/axial around a hole, or normal                                                      | S      |
| [07 Prescribed displacement](07-prescribed-displacement.md)                   | FX-6             | Move a component by a value; force it took is the headline                                                             | S      |
| [08 Symmetry](08-symmetry.md)                                                 | FX-4             | Symmetry fixture that checks the plane cuts the part; symmetry found and offered                                       | S/M    |
| [09 Elastic support](09-elastic-support.md)                                   | FX-8             | Foundation springs from N/mm³ or a pad; lift-off warning                                                               | S      |
| [10 Idealisation](10-idealisation.md)                                         | SB-1, SB-2, SB-5 | Sheet metal and straight members detected and offered with the error stated                                            | M      |
| [11 Shells from surface STEP](11-shells-surface-step.md)                      | SB-1             | S8R/S6 shells, thickness, top/bottom/worst results                                                                     | L      |
| [12 Sheet-metal mid-surface](12-sheet-metal-midsurface.md)                    | SB-2             | Exact mid-surface of constant-thickness sheet; setup remapped                                                          | L      |
| [13 Shell-to-solid ties](13-shell-solid-ties.md)                              | SB-3             | Welded or hinged shell edge on a solid face                                                                            | M      |
| [14 Beams and trusses](14-beams-trusses.md)                                   | SB-5, SB-6       | Sections from the geometry or a library, joints found, truss mechanism check                                           | L      |
| [15 Beam diagrams](15-beam-diagrams.md)                                       | SB-7             | Axial, shear, moment and torque drawn on members; one-call lists                                                       | S/M    |
| [20 Paths, faces, cuts, CSV](20-results-paths-faces-csv.md)                   | results          | Values along edges and curves, face stats, force through a cut, Save as CSV                                            | M      |
| [21 Cylinder and sphere clips](21-section-clip-shapes.md)                     | results          | GPU clips around a hole or a ball at the peak, implicit caps                                                           | M      |
| [30 Speed budget and gate](30-speed-budget-and-gate.md)                       | W1-speed         | Per-stage budget for 200k in 60 s, quiet-machine timing gate                                                           | M      |
| [31 Local peak check](31-local-singularity-resolve.md)                        | W1-speed         | `*SUBMODEL` around hot spots instead of a global re-solve (84 s today)                                                 | L      |
| [32 Threads and solver back-ends](32-solver-threads-and-backends.md)          | W1-speed         | Measured threads, iterative route for installers, PaStiX licence routes                                                | M      |
| [33 Mesh independence (GCI)](33-mesh-independence-gci.md)                     | W1-trust         | Three meshes from one size field, observed order, GCI band on the verdict's numbers, or a plain reason for none        | M      |
| [40 Windows installer](40-windows-installer.md)                               | O5               | Build on demand, verification script, signing options with costs                                                       | M      |
| [41 Intel Mac installer](41-intel-mac-installer.md)                           | O5               | osx-64 build, Rosetta and arch checks, merged update feed                                                              | S      |
| [42 On-demand build matrix](42-on-demand-build-matrix.md)                     | O5               | One release script per platform, hand-triggered workflow, no CI                                                        | S      |
| [50 Material library breadth](50-material-library-breadth.md)                 | MT               | About 40 more cited materials, trade-name and source-kind guards                                                       | M      |
| [51 Input sanity checks](51-input-sanity-checks.md)                           | MT, M3           | Impossible materials refused, implausible materials, loads and part sizes warned with the likely unit slip and its fix | S/M    |

Totals: 27 specs, 4 L, 11 M, 12 S or S/M: about 27 agent-weeks. With the lanes below in
parallel the critical path is lane E (00, 10, 11, 12, 13): about 8 calendar weeks.

## Build order

1. **00 first, alone.** It is the only spec that edits the shared tables (`LOAD_KINDS`,
   `SUPPORT_KINDS`, `ITEM_KINDS`, `errors.ts` codes, `PROBLEM_CODES`, `QUALITY_CHECK_IDS`, units,
   `deck.ts`, `request.ts`, `item-kinds.tsx`, the results command file, the MCP description).
   Ideally the same commit also lands the kinds and codes the other two folders have specified
   (assemblies 00 and study-types 00 say the same; open question R1).
2. Lanes that do not need 00 can start on day one: speed (30, then 31 and 32), installers (40,
   41, 42) and materials (50).
3. After 00 merges, every other lane starts in its own worktree.
4. Within a lane, specs land in the order listed; a lane rebases on main after each merge.

## Parallel lanes

Each lane is one git worktree. Files listed are the ones the lane writes; after 00, no two lanes
write the same file except where the last column says how the overlap is handled.

| Lane         | Specs, in order        | Starts after                               | Writes (beyond its own per-kind files from 00 §3.7)                                                                                                                                                                                                                                                                                               | Overlap and how it is handled                                                                                                             |
| ------------ | ---------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A loads-1    | 01 → 04 → 05           | 00                                         | `contracts/src/results.ts` (reaction and `remotes` rows), `server/pipeline/summary.ts` reactions, `packages/text` reactions line, `singularity.ts` `loadBoundaries`, `connectors/spider.ts` and `nodes.ts` if assemblies 07 has not created them                                                                                                  | The only lane writing `results.ts` rows; spider and allocator are assemblies I6 (whoever lands first creates, the other reads)            |
| B loads-2    | 02 → 03                | 00                                         | per-kind files only; benchmark cases                                                                                                                                                                                                                                                                                                              | none                                                                                                                                      |
| C fixtures-1 | 06 → 07 → 08           | 00                                         | `solver-calculix/src/parts/frames.ts`, `mesher-gmsh/python/symmetry.py` (08 phase 2), `packages/text` moved-support line                                                                                                                                                                                                                          | `packages/text`: different function from lane A's; rebase                                                                                 |
| D fixtures-2 | 09                     | 00                                         | `parts/face-weights.ts` is moved by 00; 09 only adds HRZ to it                                                                                                                                                                                                                                                                                    | none after 00                                                                                                                             |
| E elements-1 | 10 → 11 → 12 → 13      | 00; 13 also after assemblies 01, 02, 03    | `mesher-gmsh/python/idealise.py`, `mesh_shell.py`, `midsurface.py`, `common.py` (`close_shells`), `solver-calculix/src/parts/shells.ts`, `frd-shell.ts`, `shell-solid-tie.ts`, `study/src/idealise*.ts`, v4 decode member                                                                                                                         | v4 file owned by assemblies 01 (I3); `ContactBondedSchema.joint` lands in assemblies 00's commit                                          |
| F elements-2 | 14 → 15                | 10 (lane E's first spec); 15 also after 20 | `mesh_beam.py`, `parts/beams.ts`, `sections.ts`, `prandtl.ts`, `frd-section-forces.ts`, `viewport/src/diagrams.ts`, `study/src/truss-check.ts`                                                                                                                                                                                                    | 15 edits `results/list.ts` after lane G's 20                                                                                              |
| G results    | 20 → 21                | 00                                         | `contracts/src/commands/results/list.ts`, `clip.ts`, `server/src/results/list*.ts`, new `packages/section`, `viewport/src/section.ts`, part shader, `ListDialog.tsx`, desktop save handler, `mcp/src/tools/results.ts`                                                                                                                            | 21 rebases on 20 for `packages/section`; 21 and 15 land after study-types T1 (MCP room in `results_render`)                               |
| H speed      | 30 → (31 ∥ 32) → 33    | – (31 also after 00)                       | `benchmarks/src/timings-*.ts`, `summary.ts` (profiling only, 30), `singularity.ts` re-solve function and `mesher-gmsh/python/submodel.py`, `solver-calculix/src/submodel.ts` (31); `solve.ts`, `runner.ts`, `types.ts` `LinearSolver`, `cores.ts`, `mesh_step.py` thread options (32); `gci.ts`, `mesh-study.ts`, `mesh_step.py` size factor (33) | `summary.ts`: lane A edits reaction rows, lane H a different function; `singularity.ts`: different functions in A and H                   |
| I installers | 42, 40, 41 (any order) | –                                          | `packaging/src/release.ts`, `verify-*.ts`, `merge-update-yml.ts`, `electron-builder` config, `.github/workflows/installers.yml`                                                                                                                                                                                                                   | 42 owns the workflow file; 40 and 41 only call `release.ts`                                                                               |
| J materials  | 50 → 51                | –                                          | `material-rows.ts`, `material-sources.ts`, `material-fatigue.ts`, guards, `ATTRIBUTION.md` data section                                                                                                                                                                                                                                           | study-types 01 also edits material rows (thermal and fatigue columns): sequence with it or split rows by family file in 50's first commit |

## The collision-avoiding split (spec 00, in short)

The collision points were three: the closed kind lists (`LOAD_KINDS`, `SUPPORT_KINDS`,
`ITEM_KINDS` and the tables keyed by them in six packages), the deck writer (`deck.ts`,
`steps.ts`, `constraints.ts`, `loads.ts`, all touched by every new kind and element), and the
analysis-kind table (`analysis-kinds.ts` `items` rows). 00 removes them with the wave 0 move that
already worked for analysis types:

- **Declare every planned kind, code, unit, check id and shared field now**, with its final
  schema and a stub that refuses with `KindNotAvailable`. Later lanes change a stub to an
  implementation; they never add a line to a shared list.
- **One file per kind per layer** (contracts, study, solver parts, server request mapping, web
  panel fields, viewport glyph, gallery, skill text). Tables stay mapped types keyed by the kind
  list, so a missing entry still fails to compile; the guard test also fails on a `switch` over
  kinds outside these folders.
- **The deck becomes parts**: each kind returns a `DeckPart` (extra nodes, elements, model cards,
  constraints, step cards, outputs, its loads for equilibrium); `deck.ts` concatenates them in a
  fixed order with one shared extra-node allocator (the same file as assemblies' `nodes.ts`).
  Today's decks must come out byte-identical.
- **`analysis-kinds.ts` `items` rows** for every item kind of the three folders are written in the
  same commit (study-types owns the file and supplies the values, its I1).
- **The results command file splits** into probe, render, clip, list and export files, and the
  MCP `study_apply` description is trimmed so new kinds and commands cost about 15 characters.

## Coordination with the other two folders

| Interface                    | Agreement                                                                                                                                                                              | Named in                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Kind lists and `ITEM_KINDS`  | 00 adds every kind specified by all three folders in one commit (`shell`, `beam` here; `contact`, `connector`; `thermal`); `"temperature"` reserved in `LOAD_KINDS` for study-types 06 | study-types I1, I4; assemblies 00 |
| Study file v4                | Owned by assemblies 01; `idealisation` (10) and `thermal` join it unless it has shipped, then v5                                                                                       | assemblies I3, study-types I3     |
| Extra nodes and rigid spider | One allocator (`connectors/nodes.ts` = 00's `NodeIds`) and one linear spider (`connectors/spider.ts`) for connectors, remote loads and supports (04), remote mass (05)                 | assemblies I6, 07                 |
| Ties                         | Assemblies 03's `ties.ts` writes ties; 13 adds the shell-edge case and `joint` on bonded contact                                                                                       | assemblies I7                     |
| Remote mass                  | 05 owns the command and the `MASS` element; study-types 02 reads it in the frequency step                                                                                              | study-types I4                    |
| Fixtures in directions       | Buckling and modal benchmarks with true pinned ends wait for 06                                                                                                                        | study-types I5                    |
| Torque                       | Assemblies 06's slip benchmark needs 02                                                                                                                                                | assemblies I8                     |
| Results fields and MCP room  | Study-types T1 turns field enums into a described string; 15 and 21 land after it                                                                                                      | study-types I7, "Tool budget"     |
| Units                        | `moment`, `angle`, `foundationModulus` here; `stiffness`, `rotationalStiffness` assemblies 00; `time` study-types 00                                                                   | each 00                           |
| Material rows                | 50 adds rows; study-types 01 adds thermal and fatigue columns                                                                                                                          | study-types 01                    |

## Open questions for the founder

Grouped; the spec number says where the detail is.

**Process and coordination**

- R1 (00): one refactor commit for all three folders' kinds, or one per folder in sequence?
- 00: list unavailable kinds in `commands_describe` as "not in this build", or hide them?
- 10: ship bodies (assemblies), idealisation and thermal items in one v4 release?

**Loads and fixtures**

- 03: add angular acceleration (Euler load), **S**?
- 04: default remote load behaviour: keep deformable (proposed) or rigid? Remote supports in a
  hole's or face's frame now or later? Build a flexible remote support at all?
- 05: distributed mass (LD-10) here or in the modal spec?
- 08: "solve half" as an action that cuts the part, or only a suggestion? Mirror half models in
  the view by default?
- 09: compression-only pads by an iterative "drop springs in tension" loop now, or wait for
  contact?

**Shells and beams**

- 10: run the background coarse-solid comparison by default (one extra solve) or on request?
- 11: read per-face thickness from STEP when an exporter provides it?
- 12: mixed sheet-and-solid models (another **L**), or keep non-sheet parts solid?
- 13: default joint where a shell edge meets a solid: welded (proposed) or hinge?
- 14: section library content and licence (proposed: parametric shapes plus cited tube sizes
  from public catalogues, no standard tables); pinned frame joints now or later?

**Speed**

- 30: hold the 60 s budget on an 8-core, 16 GB laptop too, or only on the reference machine?
- 32: PaStiX licence route: write to the CalculiX author for "or later" or an exception (A),
  build an Apple Accelerate solver patch for macOS (B), accept the MKL PARDISO risk on Windows
  (C), seek counsel on a user-initiated PaStiX download (D), or stay with threads and the
  iterative route (E, specified)? Spec load combinations by superposition?

**Installers**

- 40: signing route and cost: Microsoft Artifact Signing (about US$10/month, if Graydyne is
  eligible), an OV certificate with cloud HSM (about US$200–400/year plus HSM fees), EV (little
  advantage since 2024), Microsoft Store (MSIX), or unsigned for testers. A Windows x64 test
  machine: buy, rent a cloud VM on demand, or a tester?
- 41: oldest macOS for Intel; is an Intel Mac available once per release?
- 42: ship Linux in the first public release? Use hosted runners (hand-triggered) once the
  repository is public?

**Trust**

- 33: run the three-mesh study on every run or on demand (G1); judge criteria on the band's
  worst end (G2); save the study's result (G3); least-squares with four meshes (G4).

**Materials**

- 51: refuse impossible materials in old study files (S1); should any warning block Run (S2);
  part size upper band 20 m or 100 m (S3).
- 50: which producers' datasheets to cite for moulded plastics; temperature-dependent data here
  or in study-types?
