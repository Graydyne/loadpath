# Loadpath PRD: Open-Source, Agent-Native FEA

Dec 2, 2026 · @Tyler Gibbs

## Summary

Loadpath is an open-source, agent-native structural analysis (FEA) app. You describe a part, how it is held, what loads it carries and what it must survive, and Loadpath returns a verified answer: does it hold, by how much, and how sure are we.

It runs as a desktop app, a web app, a CLI and an MCP server, all driven by one command layer. It reads STEP files from any CAD tool and links directly to [SolidCraft](https://github.com/tangency-labs/solidcraft), so a design change reruns the analysis without redoing the setup.

**Elevator pitch:** know whether a part will hold before you make it: structural analysis anyone can run, that an AI agent can drive and that proves its own accuracy.

**Why "Loadpath":** a load path is the route force takes through a structure, which is what every analysis is really asking about. It is short, says what the product does, and avoids the "-craft" pattern. It is a working name until the checks in Open questions are done.

## Problem

Most small teams that design physical parts never run a structural analysis. They overbuild, guess, or find out when a part breaks. Five things cause this:

1. **Cost and gating.** Commercial FEA (ANSYS, Abaqus, COMSOL) is priced for enterprises. SolidWorks puts serious simulation in its higher tiers and add-on packages.
2. **Open tools are hard to use.** CalculiX and code\_aster are excellent solvers, but they take hand-written text input files. The front ends (FreeCAD FEM, Salome, PrePoMax) feel dated, and PrePoMax is Windows-only.
3. **CAD and analysis are separate.** Every design change means exporting STEP again and reapplying loads and supports by hand.
4. **No path for agents.** None of these tools exposes a stable command API or MCP server, so an AI agent cannot set up, run and iterate on a study.
5. **Results are hard to trust.** The answer depends on mesh quality and setup choices. A non-expert cannot tell a real stress from a mesh artifact or a missing support.

## Objectives

Trust comes first: a fast, agent-friendly tool that gives wrong answers is worse than no tool. Objectives are in priority order.

| #   | Objective                          | How it is measured                                                                                                                         |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| O1  | Trustworthy results                | At least 95% of the public benchmark suite passes within tolerance. Every result shows its quality status.                                 |
| O2  | Fast first answer for a non-expert | A target user (Maya) goes from a STEP file to a valid linear static result in under 10 minutes, unaided, in usability tests.               |
| O3  | Fully drivable by agents           | Every UI action exists as a command. Agents complete at least 80% of the reference agent tasks unaided.                                    |
| O4  | Closed design loop with SolidCraft | After a parameter change in SolidCraft, the study reruns with loads and supports kept, no re-picking, for at least 90% of reference edits. |
| O5  | Free, open and offline             | Permissive license for the app. Works fully offline. Installers for macOS, Windows and Linux.                                              |

## Non-goals

The first release covers linear structural analysis done well. These are explicitly out:

- **Writing our own solver.** We wrap proven open solvers and mesh generators.
- **CAD modeling.** Geometry changes happen in SolidCraft or the user's CAD tool. Loadpath only simplifies geometry for analysis (removing small fillets, holes and text).
- **Nonlinear dynamics:** drop test, impact and other time-dependent nonlinear analysis. Nonlinear static analysis (contact, metal plasticity, large deformation) is in scope: see H9 and H10.
- **Other physics:** CFD, electromagnetics, explicit dynamics and crash.
- **Certification claims.** Loadpath supports engineering judgment. It never states that a design meets a code or standard.
- **Cloud HPC.** Studies run on the user's machine. Big jobs on remote clusters can come later.

## Personas

Maya and the agent are both primary, first-class users. Every capability ships for both at once: nothing is UI-only, and nothing is agent-only that a human cannot inspect. When needs conflict, a human must still be able to see and check what the agent did, so that wins.

| Persona                 | Who                                                                                               | Goal                                                                 | Key tasks                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Maya** (primary)      | Mechanical engineer at a 12-person hardware startup. Uses SolidCraft or Onshape. No ANSYS budget. | Know a part will not fail before ordering it, and show her lead why. | Import a part, set material, fix the mounting holes, apply loads, read the safety factor, iterate, export a report. |
| **Dev**                 | Robotics hobbyist with a 3D printer. Not trained in FEA.                                          | Make a part lighter or stronger without guessing.                    | Describe the load in words to an agent, get pass or fail, try a thinner version.                                    |
| **Priya**               | FEA analyst at a mid-size firm who uses ANSYS daily.                                              | Automate parameter sweeps and sanity-check commercial results.       | Script studies from the CLI, run sweeps in CI, compare against ANSYS. Sets our credibility bar.                     |
| **The agent (primary)** | Claude Code, Codex or similar, connected over MCP.                                                | Finish the user's request without a human clicking.                  | Find geometry by description, set up studies, read structured results, explain the verdict, iterate.                |

## Product principles

These settle trade-offs. When two requirements conflict, the higher principle wins.

1. **Never silently wrong.** If the model has no supports, the mesh is poor or a stress is a singularity, stop and say so. Do not report a number.
2. **Show the confidence, not just the colors.** Every result carries its quality status and a plain-language verdict next to the contour plot.
3. **Agents are first-class users.** Design each feature as a command first, then build the UI on top. If a human can do it, an agent can do it, and the reverse.
4. **One command layer.** The desktop app, web app, CLI, scripts and MCP all send the same JSON commands. There is no second API.
5. **Refer to geometry in words.** "The four mounting holes" must work as well as clicking faces, for people and agents.
6. **Shared terms, our own design.** Use the vocabulary engineers already know from SolidWorks Simulation and ANSYS: study tree, fixtures, loads, units, color maps, plot names. Decide layout and flow by what is clearest for someone running their first analysis, not by where an incumbent puts it. Many users have never used FEA; a familiar term helps everyone, a copied layout helps only switchers.
7. **Safe defaults, expert knobs one level down.** A non-expert gets a trustworthy result without touching mesh settings. Priya can still change everything.

## Key scenarios

**1. Maya checks a bracket by hand.** She opens a STEP file, picks aluminum 6061 and clicks the two bolt holes to fix them. She puts 500 N downward on the tab and presses Run. Loadpath shows peak stress, a safety factor of 1.4 against her target of 2, and a green quality badge. It points to the inside corner as the problem area. She exports a one-page report for her lead.

**2. An agent makes a part lighter.** Maya tells Claude Code: "Make this bracket as light as possible with a safety factor of at least 2 and deflection under 0.5 mm." The agent uses SolidCraft's MCP to change thickness and fillet radius, and Loadpath's MCP to rerun the study each time. After 12 iterations it returns a table of variants and recommends one that is 31% lighter. Maya watches every step live in the desktop app.

**3. Dev describes a load in words.** Dev uploads a printed hook and says: "It holds a 5 kg bag, printed in PLA." The agent finds the hook's mounting face and loading surface by asking Loadpath about the geometry. It sets up the study and reports pass or fail. It also warns that printed parts are weaker across layers, so the result is optimistic.

**4. Priya runs a sweep in CI.** Priya commits a study file and a script that varies wall thickness across 50 values. Every pull request reruns the sweep from the CLI and fails if the safety factor drops below 2. She exports a CSV and compares a few points against ANSYS.

**5. Loadpath refuses a misleading number.** A model has a sharp internal corner. Stress at the corner keeps climbing as the mesh gets finer. Loadpath marks it as a singularity and explains that the real stress depends on the corner radius. It suggests adding a fillet instead of showing a red number.

## Requirements

The first release ships with every Must. High-wants ship if ready but never delay release. Each class is ranked in order, so cuts start from the bottom. Every requirement applies to people and agents alike (principle 3).

| ID  | Need                                                                                                                            | Priority  | Objective |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | --------- | --------- |
| M1  | Bring in geometry from STEP files and from a live SolidCraft session.                                                           | Must      | O2, O4    |
| M2  | Run linear static analysis on solid parts.                                                                                      | Must      | O1        |
| M3  | Detect bad setups before solving: no supports, free bodies, missing materials, unit mistakes.                                   | Must      | O1        |
| M4  | Show quality status and a plain-language verdict with every result: mesh quality, equilibrium check, singularity flags.         | Must      | O1        |
| M5  | Every action exists as a typed command with the same behavior in UI, CLI, scripts and MCP.                                      | Must      | O3        |
| M6  | Refer to geometry by stable names and by queries (type, size, position, SolidCraft feature name). Names survive design changes. | Must      | O3, O4    |
| M7  | Assign linear elastic materials from a built-in library or custom values.                                                       | Must      | O2        |
| M8  | Apply supports: fixed, sliding, pinned on faces, edges and holes.                                                               | Must      | O2        |
| M9  | Apply loads: force, pressure, gravity, bearing load and remote load.                                                            | Must      | O2        |
| M10 | Mesh automatically with defaults a non-expert can trust, plus local refinement.                                                 | Must      | O1, O2    |
| M11 | Results: von Mises and principal stress, displacement, safety factor, reaction forces, probes, animated deformed shape.         | Must      | O2        |
| M12 | Rerun automatically when SolidCraft geometry changes, keeping the setup.                                                        | Must      | O4        |
| M13 | Results in structured form (JSON) for agents, plus rendered images for agents that can see.                                     | Must      | O3        |
| M14 | Unit-aware inputs everywhere ("500 N", "2 mm", "50 psi").                                                                       | Must      | O1, O2    |
| M15 | Save studies as open, text-based, diffable files.                                                                               | Must      | O3, O5    |
| M16 | Run the benchmark suite in CI on every change.                                                                                  | Must      | O1        |
| M17 | Export a report with setup, results, verdict and who set up each item (human or agent).                                         | Must      | O2        |
| H1  | Automatic mesh convergence study.                                                                                               | High-want | O1        |
| H2  | Parameter sweeps with tables and charts of results.                                                                             | High-want | O3        |
| H3  | Modal analysis (natural frequencies).                                                                                           | High-want | O2        |
| H4  | Linear buckling.                                                                                                                | High-want | O2        |
| H5  | Bonded contact for assemblies.                                                                                                  | High-want | O2, O4    |
| H6  | Shells and beams for sheet metal and frames, matching SolidCraft sheet metal.                                                   | High-want | O4        |
| H7  | STL and mesh input for makers.                                                                                                  | High-want | O2        |
| H8  | Web app with the same features.                                                                                                 | High-want | O5        |
| H9  | Contact between assembly bodies: no penetration, with or without friction, shrink fits and bolt preload.                        | High-want | O2, O4    |
| H10 | Nonlinear static: plasticity on a cited stress-strain curve and large deformation, judged on plastic strain.                    | High-want | O1, O2    |
| N1  | Steady-state thermal and thermal stress.                                                                                        | Nice      | O2        |
| N2  | Orthotropic materials for 3D prints and composites.                                                                             | Nice      | O1        |
| N3  | Side-by-side comparison of design variants.                                                                                     | Nice      | O3        |
| N4  | Topology optimization.                                                                                                          | Nice      | O3        |
| N5  | Fatigue life estimate.                                                                                                          | Nice      | O2        |

## Agent and MCP interface

The agent is a first-class user, so its interface is designed with the same care as the UI. It is not an afterthought on top of it.

**One command model.** Every change to a study is a JSON command. The UI sends the same commands, and they make up the undo history. A script is just a list of them, run with `loadpath run`.

```json
{
  "cmd": "load.add",
  "kind": "force",
  "target": "holes.mount[*]",
  "value": "500 N",
  "direction": "-Z"
}
```

**Two MCP modes,** like SolidCraft's. `loadpath mcp` runs headless with its own session. `loadpath mcp --connect` drives the running desktop app so the user can watch, and step in, as the agent works.

**MCP tools (first set):**

| Tool              | What it does                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `geometry.import` | Load STEP or link a SolidCraft part.                                                                                      |
| `geometry.query`  | Find faces, edges and holes by type, size, position or feature name. Returns stable names with area, normal and centroid. |
| `study.apply`     | Apply a list of commands (materials, supports, loads, mesh settings).                                                     |
| `study.check`     | Run pre-solve checks and restate the setup in words; given the request's facts, report every mismatch. Fixes suggested.   |
| `study.run`       | Mesh and solve. Long runs are async, with progress.                                                                       |
| `results.summary` | Peak values, safety factor, reactions, verdict and quality status as JSON.                                                |
| `results.probe`   | Values at named points or regions.                                                                                        |
| `results.render`  | An image of a result view, for agents that can see.                                                                       |
| `study.sweep`     | Run a parameter sweep and return a results table.                                                                         |
| `report.export`   | Write the report file.                                                                                                    |

**Guardrails:**

- Every result includes its quality block. An agent cannot get the numbers without the verdict.
- Each setup item records whether a human or an agent created it. Reports show this.
- Errors say what went wrong and how to fix it, in words an agent can act on.
- Sweeps have a size limit the user sets, so an agent cannot start 10,000 runs by accident.
- Agent evals live in the repo (an `evals/` folder, as in t3code) and run in CI against several agent clients.

## Verification and trust

Loadpath earns trust the way SolidCraft does: a public suite of reference cases with known answers, and a pass count in the README. SolidCraft reports 75 of 76 reference parts matching; Loadpath should publish the same kind of number.

**Benchmark suite, three tiers:**

| Tier                   | Cases                                                                                                                                                        | Pass tolerance                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| 1. Textbook solutions  | Cantilever deflection, plate with a hole (stress factor 3.0), thick-walled cylinder (Lamé), simply supported plate, Euler buckling, beam natural frequencies | Displacement within 2%, stress within 5%, on a converged mesh |
| 2. Industry benchmarks | NAFEMS linear elastic set, such as LE1 (elliptic membrane) and LE10 (thick plate), subject to licensing                                                      | Same as tier 1                                                |
| 3. Cross-checks        | Same models solved directly in CalculiX and code\_aster, and published comparison results                                                                    | Within 3% of the reference solver                             |

**Checks on every user study:**

- **Equilibrium:** reaction forces must balance applied loads within 0.1%.
- **Rigid body motion:** detect parts that are not held and could move freely.
- **Mesh quality:** element shape metrics, with poor regions highlighted.
- **Singularities:** stress that keeps rising as the mesh is refined is flagged, not reported as a value.
- **Convergence:** when H1 ships, peak results are checked across at least two mesh sizes.

## Technical direction

The stack follows [t3code](https://github.com/pingdotgg/t3code): a TypeScript monorepo with an Electron desktop app, a web app, a Node service and a CLI. These are decided constraints, not a full design; engineering owns everything else.

&#91;embedded content: Loadpath architecture: 4 clients, 1 core service, native tools\]

The desktop app, web app, CLI and MCP server are thin clients over one core service. Heavy compute runs in native meshing and solver programs, so TypeScript is not a speed bottleneck. SolidCraft (dashed) is an outside app Loadpath talks to.

| Layer              | Choice                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| Monorepo and build | Bun workspaces, TypeScript, Vite (vite-plus), as in t3code                                        |
| Desktop shell      | Electron with electron-builder and electron-updater                                               |
| UI                 | React 19, TanStack Router, Zustand, Tailwind CSS v4, Base UI                                      |
| 3D viewport        | three.js through React Three Fiber: contour plots, deformed-shape animation, face picking         |
| Core service       | Node.js with Effect, like t3code's server app. Command schemas shared from one contracts package. |
| Agent interface    | MCP TypeScript SDK (`@modelcontextprotocol/sdk`)                                                  |
| Meshing            | Gmsh, which also reads STEP through its OpenCASCADE kernel                                        |
| Solver             | CalculiX (`ccx`)                                                                                  |
| Quality            | Vitest with `@effect/vitest`, oxlint, Knip                                                        |

**Repo layout:**

```text
apps/desktop      Electron shell
apps/web          browser build of the same UI
apps/server       core service: commands, study model, job runner
apps/cli          loadpath run, loadpath mcp
packages/contracts       command and result schemas
packages/study           study model and pre-solve checks
packages/viewport        three.js result views
packages/mesher-gmsh     Gmsh adapter
packages/solver-calculix CalculiX adapter and results reader
packages/mcp             MCP tools over the command layer
benchmarks/       verification suite
evals/            agent task suite
```

Rust stays an option later for a fast results post-processor, if profiling shows the need.

## Release criteria

The first public release ships only when all of these hold. There are no dates in this PRD by choice; the release is ready when the criteria are met.

- **Accuracy:** every tier 1 case passes, and at least 95% of the full suite passes.
- **Equilibrium:** the check passes on every reference study.
- **Usability:** 4 of 5 target-persona testers get a first valid result in under 10 minutes without help.
- **Agents:** at least 80% success on the reference agent tasks, on at least two agent clients (for example Claude Code and Codex).
- **Performance:** a 200,000-element linear static study solves in under 60 seconds on a recent 16 GB laptop. This target needs confirming with early benchmarks.
- **Reliability:** no crashes across a 500-study soak test. Every solver failure is reported with its cause.
- **Distribution:** installers for macOS, Windows and Linux. Works fully offline.
- **Docs:** getting started guide, a command reference generated from the command schemas, and the published verification report.

## Assumptions, risks and open questions

**Assumptions to test early:**

- CalculiX and Gmsh give accurate enough results for linear static work across the benchmark suite.
- Agents can pick the right faces through geometry queries well enough to reach the 80% eval target.
- SolidCraft's MCP lets an outside tool change parameters and read updated geometry with stable face names.
- Users accept a desktop download as the main way in.

**Risks:**

| Risk                                                   | Mitigation                                                                                         |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Meshing fails on messy CAD geometry                    | Automatic geometry cleanup, fallback mesh sizes, clear errors naming the bad feature               |
| Users trust a wrong result                             | Principles 1 and 2: quality block, verdict, singularity flags, "set up by agent" labels in reports |
| GPL licenses of CalculiX and Gmsh                      | Run them as separate programs, not linked libraries. Confirm the bundling approach with a lawyer.  |
| The web app needs somewhere to run the solver          | Start with desktop. Decide between a hosted solve service and a WebAssembly build later.           |
| Geometry names break when SolidCraft rebuilds the part | Match by feature name first, then by geometric fingerprint, and ask the user when unsure           |

**Open questions:**

- [ ] Is "Loadpath" clear on trademark, npm, GitHub org name and domain?
- [ ] Bundle the solver and mesher binaries in the installer, or download them on first run?
  - Note (2026-12): the performance target needs a CalculiX built with a fast direct solver; the
    conda-forge `ccx` has only SPOOLES. `scripts/build-ccx-pastix.sh` builds CalculiX 2.24 + PaStiX
    6.4.0 from upstream sources in about 2 minutes, with libraries from conda-forge
    (`.tools/ccx-pastix`: a 6 MB ccx plus about 30 MB of OpenBLAS, Scotch, hwloc and gfortran
    runtime). Bundling that folder per platform (macOS arm64/x64, Linux, Windows) is the likely
    path, since a first-run download would need the same per-platform build hosted somewhere. PaStiX
    is LGPL-3.0 and statically linked into the GPL ccx, which is fine for a separate GPL program but
    belongs in the lawyer check on bundling. Windows is not built yet.
  - Note (2026-12): `packaging/` now bundles the tools: 198 MB of tools in a 197 MB macOS arm64
    DMG, proven offline with an empty environment. Other platforms are scripted but untested. See
    `docs/exemplars/freecad-bundle.md`.
  - Note (2026-12, D1): blocked on licence. CalculiX's source headers say GPL version 2 with no
    "or later", and PaStiX is LGPL-3.0, so no installer ships the PaStiX ccx until CalculiX's
    author confirms "or later". Every installer ships conda-forge's SPOOLES ccx;
    `scripts/build-ccx-pastix.sh` builds and records the PaStiX ccx from locked sources on macOS
    and Linux, ready for when it is cleared (`PASTIX_LICENCE` in `packaging/src/solvers.ts`;
    `docs/exemplars/freecad-bundle.md`, "Solver per platform").
  - Note (2026-12-07): the founder decided to ship the PaStiX ccx in the macOS and Linux
    installers while the question is with CalculiX's author (`docs/specs/DECISIONS.md`).
    `PASTIX_LICENCE` is cleared; each installer carries the build's recipe, every licence text
    and a written offer of the complete source, including how to rebuild with your own PaStiX.
- [ ] Can NAFEMS benchmark values be published in an open repo?
- [ ] Partner with the SolidCraft team on a shared command schema and geometry naming?
- [ ] Should modal analysis (H3) move up to Must?
- [x] License for the app itself: dual MIT OR Apache-2.0 (decided 2026-12-03).

**Decision log:**

| Date       | Decision                                                               | Why                                                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-02 | Agents are first-class users alongside Maya                            | Agent-native is the core bet. Every feature ships as a command first.                                                                                                                 |
| 2026-12-02 | No timeline in this PRD                                                | Release is gated on criteria, not dates.                                                                                                                                              |
| 2026-12-02 | Working name "Loadpath"                                                | Descriptive, short, not "-craft". Pending checks.                                                                                                                                     |
| 2026-12-02 | TypeScript and Electron (t3code-style stack), not Rust                 | Strong three.js viewport tooling. Heavy compute runs in native solver binaries anyway.                                                                                                |
| 2026-12-02 | Wrap CalculiX and Gmsh instead of writing a solver                     | Proven, open solvers. The gap is the front end.                                                                                                                                       |
| 2026-12-02 | Build FEA before an open AnyLogic                                      | Best fit with SolidCraft, mature solvers, easiest to verify.                                                                                                                          |
| 2026-12-03 | Contact between bodies is in scope (H9)                                | Assemblies are what keeps SolidWorks Simulation users from switching; see docs/PARITY.md.                                                                                             |
| 2026-12-10 | Nonlinear static (plasticity, large deformation) is in scope (H10)     | Approved by the founder as a deliberate change to the old non-goal. Trust first: every curve cited, the verdict on plastic strain, refused without a curve; see docs/PARITY.md ST-12. |
| 2026-12-04 | Lead with the job, not the incumbent; borrow its terms, not its layout | Many users have never used FEA, and "alternative to SolidWorks Simulation" invites a feature comparison Loadpath cannot win yet.                                                      |
