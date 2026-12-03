# Code-quality plan (2026-12-03)

Merged from four strict reviews of the whole codebase: core domain; server, MCP, CLI and desktop; web; viewport, report and benchmarks.

Every wave follows `docs/EFFECT.md` (Effect v4 conventions): tagged errors, services and layers, `effect/process` for tools, and fibers for jobs. W1-tools, W2-session, W2-jobs and W2-errors carry most of the Effect migration.

One pattern runs through every finding: **a concept is computed in several places and the copies drift**. Each fix applies the same move: compute it once, as typed data, in the layer that owns it, and have every surface render that data.

## Live bugs (fix test-first, before or inside the refactor that owns them)

| Bug | Fixed by |
|---|---|
| The PNG's safety-factor plot is inverted (minimum shown blue, not red) | W1-plot |
| The PNG's displacement scale starts at the minimum; the app's starts at 0 | W1-plot |
| The legend says "above scale" for a yield below the scale | W1-plot |
| The PNG's colours differ from the app's (above-range grey, fail red, axis triad) | W1-plot |
| A safety factor of 12.5 shows as "12.5" in the headline but "13" in the figures and the report | W1-numbers |
| `sweep --assert vm<X` passes on an untrusted peak that `run` refuses | W2-metrics |
| Evals fail to decode a detached geometry (they use the wrong status literal) | MCP agent (in flight) |
| A sliding support on a hole passes `check` but fails `run`; pinned and bearing supports aren't re-checked after a re-import | W1-support |
| No ccx lookup prefers the documented PaStiX build | PaStiX agent (in flight) |
| "Add a fillet" does nothing outside the mock | W3-capabilities |
| The next-name placeholder uses count+1, but the server uses counters, so the placeholder can say Fixed-2 when the server creates Fixed-3 | tree agent (in flight) |
| A query preview leaves a stale highlight after a match turns into an error | W3-preview |
| The menu's "Pause Agents" holds TCP, so the agent hangs instead of getting `AgentsPaused` | W2-pause |
| `agents.pause` and `study.cancel` are missing from the Busy fix text and from the mock's read set | W2-catalog |

## Wave 1: shared models (run in parallel; the file sets don't overlap)

- **W1-plot: `plotModel` in @loadpath/viewport.** It feeds the PNG renderer, the app legend and callouts, and the server. It brings `VIEWPORT_TOKENS` and a generated CSS file. *Started.*
- **W1-numbers: one formatter module in contracts.** It holds formatNumber, formatFactor, formatPercent, formatCount, formatPoint and tidyNumbers. It deletes 4 significant-digit formatters, 3 `tidyNumbers`, 3 safety-factor formats and 5 point formatters. A lint-style test bans `toFixed`, `toPrecision` and `Intl.NumberFormat` outside it.
- **W1-report: `reportModel` in @loadpath/report.** `toHtml(model)` and the React ReportPage render the same model. Check lines, key results, item titles and history come from one place.
- **W1-faces: `FaceInfo` as a union tagged on `kind`, owned by contracts.** The mesher decodes into it, which deletes about 44 optional-field checks and the mesher's duplicate schema. Selectors get a decoded `by` tag (the wire bytes are unchanged), which deletes about 20 `"x" in` checks. The fingerprint becomes `fingerprintOf(signature)`. *This waits for the import-timeout agent to leave mesher-gmsh.*
- **W1-support: one `supportGeometry(kind, target, geometry)` in study.** It is used by apply, checkStudy (after re-match) and the server request builder. Following SolidWorks convention, a Roller/Slider needs planar faces, so `check` refuses one on a cylinder.
- **W1-tools: one tool resolver and one `runProcess` supervisor.** These replace 4 lookups and 2 spawn helpers. A single `TOOLS` table in packaging/layout feeds the desktop, build and verify. *This waits for the PaStiX agent.*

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

## Clean room
`docs/CLEAN-ROOM.md` sets the rules. Vendor trademarks are banned from product text and identifiers, and a test enforces it. PropertyManager becomes PropertiesPanel. The SolidWorks-style result names stay by decision.

## Guards that stop each class of bug coming back

- A ban on `toFixed`, `toPrecision` and `Intl.NumberFormat` outside the formatter module.
- A ban on `{"cmd"` literals outside the typed fix helper.
- Type-level tests: exhaustive handler table, typed `CommandClient.run`, `FaceInfo` narrowing.
- Parity by construction: the PNG, app and report render one model, so the string-parity tests are deleted rather than kept.
- contract.test compares mock and server text and event sequences.
- Freshness tests for the generated token CSS, the brand icons and the font atlas.
