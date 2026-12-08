# Code-quality plan (2026-12-03)

Merged from four strict reviews of the whole codebase: core domain; server, MCP, CLI and desktop; web; viewport, report and benchmarks.

Every wave follows `docs/EFFECT.md` (Effect v4 conventions): tagged errors, services and layers, `effect/process` for tools, and fibers for jobs. W1-tools, W2-session, W2-jobs and W2-errors carry most of the Effect migration.

One pattern runs through every finding: **a concept is computed in several places and the copies drift**. Each fix applies the same move: compute it once, as typed data, in the layer that owns it, and have every surface render that data.

## Live bugs (fix test-first, before or inside the refactor that owns them)

| Bug                                                                                                                                      | Fixed by                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| The PNG's safety-factor plot is inverted (minimum shown blue, not red)                                                                   | W1-plot                  |
| The PNG's displacement scale starts at the minimum; the app's starts at 0                                                                | W1-plot                  |
| The legend says "above scale" for a yield below the scale                                                                                | W1-plot                  |
| The PNG's colours differ from the app's (above-range grey, fail red, axis triad)                                                         | W1-plot                  |
| A safety factor of 12.5 shows as "12.5" in the headline but "13" in the figures and the report                                           | W1-numbers               |
| `sweep --assert vm<X` passes on an untrusted peak that `run` refuses                                                                     | W2-metrics               |
| Evals fail to decode a detached geometry (they use the wrong status literal)                                                             | MCP agent (in flight)    |
| A sliding support on a hole passes `check` but fails `run`; pinned and bearing supports aren't re-checked after a re-import              | W1-support               |
| No ccx lookup prefers the documented PaStiX build                                                                                        | PaStiX agent (in flight) |
| "Add a fillet" does nothing outside the mock                                                                                             | W3-capabilities          |
| The next-name placeholder uses count+1, but the server uses counters, so the placeholder can say Fixed-2 when the server creates Fixed-3 | tree agent (in flight)   |
| A query preview leaves a stale highlight after a match turns into an error                                                               | W3-preview               |
| The menu's "Pause Agents" holds TCP, so the agent hangs instead of getting `AgentsPaused`                                                | W2-pause                 |
| `agents.pause` and `study.cancel` are missing from the Busy fix text and from the mock's read set                                        | W2-catalog               |

## Wave 1: shared models (run in parallel; the file sets don't overlap)

- **W1-plot: `plotModel` in @loadpath/viewport.** It feeds the PNG renderer, the app legend and callouts, and the server. It brings `VIEWPORT_TOKENS` and a generated CSS file. _Started._
- **W1-numbers: one formatter module in contracts.** It holds formatNumber, formatFactor, formatPercent, formatCount, formatPoint and tidyNumbers. It deletes 4 significant-digit formatters, 3 `tidyNumbers`, 3 safety-factor formats and 5 point formatters. A lint-style test bans `toFixed`, `toPrecision` and `Intl.NumberFormat` outside it.
- **W1-report: `reportModel` in @loadpath/report.** `toHtml(model)` and the React ReportPage render the same model. Check lines, key results, item titles and history come from one place.
- **W1-faces: `FaceInfo` as a union tagged on `kind`, owned by contracts.** The mesher decodes into it, which deletes about 44 optional-field checks and the mesher's duplicate schema. Selectors get a decoded `by` tag (the wire bytes are unchanged), which deletes about 20 `"x" in` checks. The fingerprint becomes `fingerprintOf(signature)`. _This waits for the import-timeout agent to leave mesher-gmsh._
- **W1-support: one `supportGeometry(kind, target, geometry)` in study.** It is used by apply, checkStudy (after re-match) and the server request builder. Following SolidWorks convention, a Roller/Slider needs planar faces, so `check` refuses one on a cylinder.
- **W1-tools: one tool resolver and one `runProcess` supervisor.** These replace 4 lookups and 2 spawn helpers. A single `TOOLS` table in packaging/layout feeds the desktop, build and verify. _This waits for the PaStiX agent._

## Wave 2: one command catalog (after the MCP-guidance agent finishes)

- **W2-catalog.** Each command gets a closed `access` field (setup | look | job | file | replace | control). These are derived from it: `isMutating`, `LOOK_COMMANDS`, `allowedDuringJob`, the Busy fix text, and the MCP annotations.
- **W2-session.** A typed handler table `{[K in CommandName]: Handler<K>}`. session.ts (1052 lines) splits into state, jobs, assets, files, analysis, report, agents, handlers and index. One `JobState`, plus `ResultsState` as a union.
- **W2-client.** One typed `CommandClient.run<K>()`, which decodes only at the WebSocket. It deletes the CLI's shape sniffing, `decodeSummary`, `problems.ts` and the per-tool decoders.
- **W2-apply.** A server-side `study.apply {commands, dryRun}` folds the commands in memory and commits once. It deletes the client-side rollback and its race.
- **W2-jobs.** The session owns run attaching. It deletes most of mcp/jobs.ts and `waitForOtherRun` polling.
- **W2-metrics.** `metricsOf(summary)` in contracts, used by run assertions, sweep rows, CSV and text.
- **W2-errors.** Every error leaves through `errorReply`. The CLI's failure type becomes `usage | tool`. `unknownCommandError` lives in one place.
- **W2-text.** Human text moves to a shared package used by MCP and CLI. `history.change` is stored without the author prefix, which deletes three string strips.
- **W2-pause.** Pause exists only as the session command, which deletes the desktop TCP-holding proxy.
- **W2-rpc and W2-ipc.** Typed tables for the JSON-RPC methods and the desktop IPC channels. `apps/server/src/main.ts` is deleted in favour of `loadpath serve`.
- **W2-tools-env.** Tool paths are passed explicitly into `createSession`. The process.env side effect goes.
- **W2-mock.** The browser-safe session core moves to a shared module, and the web mock becomes an `Engine` adapter. contract.test compares text and events, not only shapes.

## Wave 3: web state and study model

- **W3-run.** One `run` union with a pure `reduceRun` replaces 5 nullable fields.
- **W3-ui.** `mode` becomes a union (idle | editing | probing); `Editor` targets become `{new}|{edit}`; named actions replace the public `set`; the store import cycle is broken.
- **W3-tree.** A pure `treeModel(snap)` returns `TreeNode[]` with a single `onAction`. Warnings come from `snap.problems`.
- **W3-kinds.** One per-item-kind UI table (title, icon, defaults, quantity), iterated over `SUPPORT_KINDS` and `LOAD_KINDS`.
- **W3-capabilities.** A client `capabilities` record replaces the 7 `kind === "mock"` branches. Advisors move to study as `suggestTargets`.
- **W3-preview.** Preview faces keyed by source. The sync effect is deleted.
- **W3-commands.** `CommandId` is checked at compile time; fixAction uses `findItem().kind`.
- **W3-gallery.** `summaryFixture()` built on `verdictOf` deletes about 30 hand-written headlines and the DOM-clicking effect.
- **W3-items.** Study items become one ordered `items` list, with study file v2 and a v1 reader. The file schema is derived from the model schema, which deletes 4 casts.
- **W3-describe.** `change()` emits typed change facts, which deletes the second command switch and the before/after diff.
- **W3-fixes.** `Problem.command: SuggestedFix`. Fix text is built from typed commands; a test decodes every embedded `{"cmd"` fragment, and a lint rule bans the literal.
- **W3-bench.** Case models are derived from the script (`modelOf`), which deletes `consistent()` and the cross-check copies. `openBench()` gives typed calls and one pool.
- **W3-font.** The font atlas is generated from pinned @fontsource packages into `generated/`, with a freshness test.

## Wave 4: tooling guards (after waves 1-3 are green; ideas from t3code)

- **W4-lint. A project oxlint JS plugin (`tools/oxlint-plugin-loadpath`), each rule with its own test.** It turns the grep-style guard tests into lint rules that point at the exact line: the number-format ban (`toFixed`, `toPrecision`, `Intl.NumberFormat` outside contracts/format.ts), the clean-room trademark ban, the `{"cmd"` literal ban, and `no-command-ids` in agent text. It also adds `no-em-dash-copy`, `no-manual-effect-runtime-in-tests` (use `it.effect`), `no-polling-loop-in-tests` and `no-native-title-tooltip`. The old guard tests are deleted once their rule passes on a planted violation.
- **W4-knip.** knip, with a config for the workspaces, finds unused files, exports and dependencies. Run it once to delete what the waves left behind, then add it to `bun run check`. _Done: `knip.json`, `bun run knip`, part of `bun run check`._
- **W4-browser.** Vitest browser mode (Playwright, Chromium) for `*.browser.test.tsx`: viewport hover, picking, the legend and the probe on a real WebGL canvas. jsdom stays for everything else.
- **W4-licenses (blocks any installer release).** The DMG ships CalculiX and Gmsh (GPL), PaStiX (LGPL) and OpenBLAS without their licence texts or a source offer, and ATTRIBUTION.md doesn't list them. The fix:
  - `packaging/` copies each tool's licence into the bundle and writes `THIRD-PARTY-LICENSES.txt` from the npm packages plus the TOOLS table;
  - add a written source offer for the GPL and LGPL tools, and the PaStiX patch;
  - add a dependency licence check that blocks copyleft npm packages;
  - add `NOTICE`;
  - a verify step fails a bundle that has a binary with no licence.

## From the SolidCraft study (`docs/exemplars/solidcraft.md`)

- **S-safety.**
  - Agent file paths are limited to the study folder plus folders the user allows. Today `resolvePath` accepts any absolute path, so an agent can overwrite any file through save or report.
  - The desktop app's agent server (always on since the "Let AI agents connect" switch was removed) always uses a per-launch token, written to a file only the user can read. The server already supports a bearer token, but it's optional and off by default. Loopback-only and the Origin check stay.
- **S-selection.** Every bridged MCP reply includes the user's current selection (faces and the tree item), so "fix this hole" works.
- **S-expect.** `study_apply` and `study_run` take an optional `expect` (face count and area, total load, mass, a hand-calculated peak), and a mismatch fails the call. This goes with W2-apply.
- **S-known-failures.** Benchmark cases known to fail are listed. An unlisted failure, or a listed case that starts passing, fails the run. This goes with W3-bench.
- **S-properties.** Property tests on random models check linearity, superposition, rotation and scale invariance, and equilibrium. They also check that a failed apply changes nothing, and that undo and redo round-trip.
- **S-fresh.** An edited study must write the same solver deck and summary as the same setup built from scratch. This guards W1-support and W2-apply.
- **S-live-link.** First, a spike on whether Gmsh keeps SolidCraft's persistent face names from a STEP export. Then faces are matched by name before fingerprint, the geometry is stamped with SolidCraft's revision, and a run is refused after a failed rebuild. The face type change goes in with W1-faces.

## From the solid-glass study (`docs/exemplars/solid-glass.md`, after W3 frees the web files)

- **G-refused.** When agents are paused, the session emits `agents.refused {author, command}`. The app keeps one line up until the user resumes: "Claude Code is waiting to add a fixture on hole1." It has a "Resume agents" button.
- **G-now.** The activity pill shows what the agent is doing now (the cursor's present-tense phrase), not its last change.
- **G-one-notice.** A finished run is announced once. The feed row gets a small dot (red only for a fail) and a sentence with the duration. The toast only fires when the window isn't in front.
- **G-motion.** A shared `useReducedMotion` hook that also reacts to changes; `frame.ts` reads the setting once. With reduced motion the agent face highlight is a steady tint, and the frame loop stops while the window is hidden.
- **G-fold.** Agent bursts of more than 3 changes fold to the newest row plus "N earlier changes". Undo for the whole burst stays.
- **G-elapsed.** An elapsed timer for jobs with no estimate (import, open, sweep, report).
- Credit Solid Glass (MIT) in ATTRIBUTION.md when the elapsed hook or the frame-loop gating lands.

## From the Pascal study (`docs/exemplars/pascal.md`)

- **P-unsaved (data loss, first).** The snapshot carries a saved revision. Close and quit ask to save when the study has unsaved changes. An autosave recovery copy is offered on the next launch, and it never replaces a study that has geometry with an empty one.
- **P-doctor.** `loadpath doctor`: pass/warn/fail checks for Node, ccx (PaStiX or not), gmsh, a writable study folder, the agent token file's permissions, MCP client configs and the server.
- **P-follow.** The camera follows the agent's focus, staying at least 1.5 s on each target. Touching the camera pauses following, and a button resumes it.
- **P-xray.** Selected and agent faces stay visible through the part, drawn dimmed when hidden.
- **P-section.** A section view of the results: a clip plane first, then the cut face filled from the volume mesh.
- **P-hints.** `hintsFor(mode)` gives one hint line for each mode. This goes with W3-ui.
- **P-render-current.** `results_render {view:"current"}` renders exactly what the user is looking at.
- **P-pick-tests, P-perf, P-scene-ready.** Picking tests on a fake canvas without WebGL, `?perf` timings, and a scene-ready signal for screenshots. These go with W4-browser.
- **P-no-kind-switch.** A lint rule against per-kind switches, plus a `review-architecture` repo skill. These go with W4-lint.

## From the Ansys Mechanical and free-tools studies (`docs/exemplars/ansys-mechanical.md`, `free-fea-tools.md`)

- **A-error.** CalculiX already writes a stress error estimate to every `.frd`, and the results reader skips it. (W1-error found it is a heuristic percentage, not an energy norm, and computes a Zienkiewicz–Zhu estimate instead; docs/RESULTS-METHOD.md.) Read it and plot it. Feed it into the convergence check, with a note on how much node averaging lowers peaks.
- **A-mesh-retry.** When Gmsh fails, retry with another algorithm or size, and say which face failed and what fixed it. This partly exists in `mesh_step.py`; the remaining work is re-meshing only the failing surface, because bracket 0 spends 320 s on whole-part re-meshes.
- **A-moments.** Reaction moments, plus a moment-balance check, alongside the force check.
- **A-remote.** A rigid or deformable choice for remote loads, plus remote moment and remote displacement.
- **A-converge.** The user picks what to converge (quantity, allowed change, loop limit), excluding singular spots.
- **A-bench.** Add five textbook cases: Timoshenko's parabolic cantilever, the quarter-circle bar loaded out of plane, circular plates, the disc squeezed across a diameter, and the Winkler curved beam. Check the page numbers against the books.
- **A-preview-token.** `study.apply {dryRun}` returns a token, and applying with that token commits exactly what was previewed, or is refused.
- Later horizons, already in the PRD: bonded multi-body contact, then modal and buckling.

## Found while verifying

- **Thin-wall rule (fixed).** `autoMesh` now refines both faces of a wall thinner than two elements (opposing planar faces that overlap, `thin-walls.ts`) to half its thickness, within the 150k budget. `ss-plate-pressure`'s plate faces go to 2.5 mm. The auto meshes that change are the `plate-with-hole` example and the benchmark parts `plate-hole-kt`, `ss-plate-pressure`, `nafems-le1` and `long-beam-self-weight`: each was under two elements through a wall. Benchmarks mesh at their own sizes, so their results are unchanged.
- **axial-bar hot spots and the re-solve estimate (fixed).** The bar's three "hot spots" were rounding: under sliding supports every surface node is at 99.999 MPa ± 1e-9, and the check took the three highest. A hot spot must now stand 1% above the median surface stress (`SPOT_CONTRAST`), so the bar keeps its first mesh (4356 elements at 2.5 mm); with its root fixed the corner still stands out (2% at 5 mm, 26% at 2.5 mm) and is reported singular (`uniform-stress.test.ts`). The estimate was not too pessimistic: refining all three spots really gives 2.6x the nodes. Calibrated against 31 real refinements of the benchmark models (`resolve-meshes.json`, `resolve-estimate.test.ts`): the estimate now counts the zone around the face's edges and `EDGE_PER_FIELD_SIZE` is 1.28; geometric mean 1.0, every spot within 0.59–1.80x (was 0.5–2.2x). Faces of plates thinner than the refinement zone are still the high end.
- **PaStiX memory estimate (refit).** Measured on peak memory footprint, not RSS (`scripts/measure-solver-memory.sh`, `pastix-memory.json`): the old estimate was 1.5x over a SimJEB bracket at 299k nodes and 0.93x, under, a solid shaft at 101k. Now 1.3 × 2.2 GB × (nodes/100k)^0.9, at least 1.3x over all eight measurements. The SimJEB references it skips are 477k–1.7M nodes; a bracket at 477k needs about 10 GB, so most do not fit 60% of a 24 GB machine with any estimate.
- **cancel.test (fixed).** `study.cancel` answered while ccx was still running. The three children were the `ccxSolvers` probes, which can't be interrupted and run on the first solve in a process. The server's solver wrapped its Promise work in `Effect.promise((signal) => ...)`, which aborts on interruption but does not wait. Now that work goes through `untilSettled` (`@loadpath/tools`), which does wait. A source test bans the old pattern, and cancel.test has a deterministic stand-in-ccx case.
- **Setup renders streak on flat faces (open; the headless renderer's owner is fixing streaks).** `prepareMesh` in `packages/viewport/src/headless/mesh.ts` welds coincident vertices across CAD faces before it averages vertex normals, so a flat face bends towards the hole or edge beside it and Gouraud shading draws fan-shaped streaks (visible on `l-bracket.step`'s setup render). Average normals over each CAD face's own vertices; the tessellation already keeps a copy per face. The README demo works around it in `docs/hero/scripts/real/clean.ts` (`smoothWithinFaces`); delete that once the renderer is fixed, and pin it with a test that a flat face renders one shade.

## Clean room

`docs/CLEAN-ROOM.md` sets the rules. Vendor trademarks are banned from product text and identifiers, and a test enforces it. PropertyManager becomes PropertiesPanel. The SolidWorks-style result names stay by decision.

## Guards that stop each class of bug coming back

- A ban on `toFixed`, `toPrecision` and `Intl.NumberFormat` outside the formatter module.
- A ban on `{"cmd"` literals outside the typed fix helper.
- Type-level tests: exhaustive handler table, typed `CommandClient.run`, `FaceInfo` narrowing.
- Parity by construction: the PNG, app and report render one model, so the string-parity tests are deleted rather than kept.
- contract.test compares mock and server text and event sequences.
- Freshness tests for the generated token CSS, the brand icons and the font atlas.
