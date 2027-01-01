<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/brand/wordmark-color-dark.svg">
    <img alt="Loadpath" src="apps/web/public/brand/wordmark-color-light.svg" height="48">
  </picture>
</p>

Know whether a part will hold before you make it. Loadpath is free, open-source structural analysis that you, or an AI assistant like Claude, can set up and run. It tells you plainly whether the part holds and how far to trust the answer.

<p align="center">
  <a href="https://github.com/Graydyne/loadpath/releases/latest/download/Loadpath-arm64.dmg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/download-macos-dark.svg">
      <img alt="Download Loadpath for macOS" src="docs/images/download-macos-light.svg" width="212" height="44">
    </picture>
  </a>
  <br>
  For Macs with Apple silicon. <a href="https://github.com/Graydyne/loadpath/releases">All releases</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/hero-poster-dark.png">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/hero-poster-light.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.gif">
    <img alt="Claude Code, in a terminal beside Loadpath, is asked whether the robot arm link holds 100 N at 800 mm reach with a safety factor of 2; its Loadpath tool calls fix the root bolt holes, load the payload bolt holes and run the study as the app follows along, and the von Mises plot arrives with the verdict, which Claude Code repeats: Holds, safety factor 3.72, target 2, Trusted" src="docs/images/hero-light.gif" width="860">
  </picture>
</p>

<p align="center">
  <a href="#get-started"><b>Get started</b></a> ·
  <a href="#connect-an-ai-assistant"><b>Connect an AI assistant</b></a> ·
  <a href="#verification"><b>See the verification results</b></a> ·
  <a href="examples/"><b>Example parts</b></a>
</p>

## Known problems in 0.1.17

- **Loadpath can say a part holds when it would yield.** It can miss the stress beside fixed edges and sharp corners, so the safety factor and fatigue life can read much too high. Short pins, bosses, lugs, tabs, round bars, tubes and parts with holes are worst, and a finer mesh can make it worse. Check these by hand. This affects every version so far.
- **In contact and bolted joints, stress and movement can read far too low,** sometimes by 10 times or more, when the load is light and the part is long or thin. In one test, Loadpath said a bolted arm held at 0.124 mm against a 0.2 mm limit, when it really moves 0.277 mm. This affects 0.1.10 and later.
- **Stress near bonded joints can be wrong** when there is a gap between the parts, or the joint is curved or a press fit. Loadpath doesn't warn you about this.
- **A green or amber badge doesn't always mean the result was checked on a finer mesh.** The check can also look at the wrong spot, or at the wrong part when a study has two materials.
- **Loadpath can say a bolted joint holds when a bolt is too weak.** It sometimes skips a bolt, and its bolt safety factor leaves out shear. Check every bolt by hand.
- **A part with no yield strength entered is skipped.** The study can still say "Holds".
- **The company minimum can pass a part that falls below it,** if the part has bolts or would yield before it buckles.
- **The force listed for each support can be wrong** where two supports share an edge. The total is right, but don't size a bolt from a single support's number.
- **In studies where metal yields, Loadpath can miss a spot that has stretched too far.** It leaves out some places beside fixed edges and sharp corners.

Fixes are in progress. Until then, don't rely on Loadpath alone for a safety decision.

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.svg">
    <img alt="How Loadpath works, in six steps: a STEP file; set up the study (material, fixtures, loads); mesh with Gmsh; solve with CalculiX; check the result (equilibrium, convergence, singularities); verdict and report" src="docs/images/how-it-works-light.svg" width="860">
  </picture>
</p>

You set up a study the way you would in SolidWorks Simulation: pick a material, hold faces with fixtures, and apply forces or pressures. Loadpath meshes the part, solves it, then checks its own answer before showing it. People and agents use the same command layer, so anything you can click, an agent can do, and you watch it happen. More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

An unedited run, with Claude Code driving the app through the MCP server (the solve is sped up 8×):

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/real-run.gif">
    <img alt="Unedited run: Claude imports the bracket, fixes the base holes, loads the top of the upright, solves, and turns to the weakest spot" src="docs/images/real-run-light.gif" width="860">
  </picture>
</p>

## Features

<img src="docs/images/features/verdict.svg" width="18" height="18" align="top" alt=""> **A verdict first.** Each run opens with one sentence: does the part hold its target safety factor, and where is it weakest. Each verdict also says how far to trust it: trusted, trusted with caveats, or not trusted.

<img src="docs/images/features/trust.svg" width="18" height="18" align="top" alt=""> **Results you can trust, or a clear reason not to.** Every run checks force equilibrium, whether the peak stress converges on refinement, and mesh quality. It also finds stress singularities at sharp corners, hatches them, and leaves them out of the verdict.

<img src="docs/images/features/verdict.svg" width="18" height="18" align="top" alt=""> **Past yield and past small deflection.** Switch on plasticity and Loadpath lets the metal yield on its true stress-strain curve, which must cite its source (it never invents one). The verdict then judges plastic strain, not yield: "Yields locally: 0.4% plastic strain at the fillet, below the 5% limit; springs back with 0.02 mm permanent set." Large deformation follows thin flexures as they turn, and a linear run that turns too far says so.

<img src="docs/images/features/heat.svg" width="18" height="18" align="top" alt=""> **Heat too.** Thermal studies give the temperatures under fixed temperatures, convection, heat flux, heat power and radiation, steady or over time, and judge the hottest point against your limit. Each run checks that heat in equals heat out; a steady run also checks the peak on a finer mesh, and a run over time checks the time step. Thermal stress loads a static study with those temperatures on the same mesh, or with one uniform temperature.

<img src="docs/images/features/setup.svg" width="18" height="18" align="top" alt=""> **Familiar terms.** The study tree, fixtures (Fixed Geometry, Roller/Slider, Fixed Hinge), loads (Force, Pressure, Gravity, Bearing, Remote) and plots use the terms engineers already know. Coming from SolidWorks Simulation? The study tree, fixtures, loads and plots work the way you expect.

<img src="docs/images/features/agents.svg" width="18" height="18" align="top" alt=""> **Built for agents.** Loadpath has an MCP server with 25 tools (21 without the app) and a CLI with JSON output. Agents pick faces by name, or by a CadQuery-style selector such as `>Z` or `%CYLINDER and |Z`. Their edits appear live in the app, with an agent cursor, and can be undone like yours.

<img src="docs/images/features/reports.svg" width="18" height="18" align="top" alt=""> **Reports.** It exports a report as HTML, PDF or Word, with the verdict, the checks, the plots, the reactions and the full setup history. A [company standards file](docs/STANDARDS.md) adds your own materials, minimum safety factor and required checks; every verdict is judged against it, and the report says which standards applied.

<img src="docs/images/features/offline.svg" width="18" height="18" align="top" alt=""> **Offline.** The desktop app bundles CalculiX and Gmsh and runs without a network connection.

<details>
<summary>Watch Claude use each feature</summary>

<table>
<tr>
<td><img src="docs/images/tour/1-fixtures.gif" width="420" alt="Fixtures: a sliding support under the base"><br>Fixtures: a sliding support under the base</td>
<td><img src="docs/images/tour/2-loads.gif" width="420" alt="Loads: pressure and gravity"><br>Loads: pressure and gravity</td>
</tr>
<tr>
<td><img src="docs/images/tour/3-mesh.gif" width="420" alt="Mesh: refine a fillet and run again"><br>Mesh: refine a fillet and run again</td>
<td><img src="docs/images/tour/4-trust.gif" width="420" alt="Trust: the checks behind the verdict"><br>Trust: the checks behind the verdict</td>
</tr>
<tr>
<td><img src="docs/images/tour/5-plots.gif" width="420" alt="Plots: safety factor and a probe on the weakest spot"><br>Plots: safety factor and a probe on the weakest spot</td>
<td><img src="docs/images/tour/6-iterate.gif" width="420" alt="Iterate: 6061 fails, 7075 holds"><br>Iterate: 6061 fails, 7075 holds</td>
</tr>
<tr>
<td><img src="docs/images/tour/7-report.gif" width="420" alt="Reports: export a PDF and open it"><br>Reports: export a PDF and open it</td>
<td><img src="docs/images/tour/8-undo.gif" width="420" alt="Undo: take back Claude's change"><br>Undo: take back Claude's change</td>
</tr>
</table>

</details>

## Get started

Loadpath is pre-release. Run it from source on macOS or Linux:

```sh
scripts/setup-tools.sh --with-pastix   # CalculiX (with PaStiX) and Gmsh into .tools/ (needs micromamba)
bun install
bun run dev:web                        # the app in your browser
```

If something is missing, `node apps/cli/bin/loadpath.js doctor` checks the tools, token files, MCP clients and server, and says how to fix each.

Or work from the command line. A study is a JSON list of the same commands the app sends:

```sh
node apps/cli/bin/loadpath.js commands                          # every command, with examples
node apps/cli/bin/loadpath.js run study.json --assert pass      # exit code 3 unless the verdict passes
```

With the Loadpath app installed, `run` (and `sweep`, `converge`, `render`, `report` and `export`) works in the app, in a tab of its own behind the one you have open, so you see the part, the run and the verdict. `--headless` keeps it out of the app and is meant for CI and batch work; `$CI` does the same. The output always says where it ran (`ranIn` in the JSON). To have an assistant work with you, connect it over MCP (below) rather than having it run the CLI.

Piped or captured, the CLI prints one JSON document; `--human` forces text and `--json` forces JSON.

Installers are built with `packaging/`: macOS (signed and notarised), and Linux x64 (AppImage, .deb) and Windows x64 (installer and portable app, unsigned for now) from the same Mac. [packaging/PLATFORMS.md](packaging/PLATFORMS.md) says what each has been tested on; the Linux and Windows builds have so far run only in an emulated x86-64 container (Windows under Wine), not on real PCs.

## Connect an AI assistant

The app works on its own: you can set up, run and report every study yourself. If you use an AI assistant such as Claude, it can do the same for you, and you watch it happen in the app. Loadpath has no built-in chat and asks for no keys; it works with the assistant you already have. No code is needed.

In the app, click **Connect an agent** in the title bar, then **Connect** next to Claude Desktop. Quit and reopen Claude Desktop, then ask it about your part, for example "Does this bracket hold 500 N with a safety factor of 2?". The same list connects Claude Code, Cursor, Codex and Gemini CLI, and any other assistant that supports MCP servers can start `loadpath mcp` itself. Every change the assistant makes shows up in the app with its name and can be undone, and **Pause agents** stops it mid-task.

### From a terminal

If you would rather connect from a terminal, first put the `loadpath` command on your PATH: in the app, choose **Loadpath › Install Command Line Tool** (File menu on Linux). It links `~/.local/bin/loadpath` (no password; it tells you if that folder is not on your PATH yet) or `/usr/local/bin/loadpath` (asks for an administrator's password) to the command inside the app, which runs with the app's own runtime and tools, so you need no Node and it keeps working when the app updates. Then register the MCP server with one command:

```sh
loadpath mcp setup claude-desktop   # also: claude (Claude Code), cursor, codex, gemini
```

It edits only that client's user config, and running it again changes nothing. Clients that may be opened from the Dock (all but Gemini CLI: the Codex and Claude Code desktop apps read the same config as their terminal commands) get the link's full path, so they need no PATH of their own. `loadpath mcp` opens the app when it is installed and not running, and if it has to work without it, the assistant tells you so. While the desktop app is open (it always accepts agents), or `loadpath serve` is running, the agent drives the study you are watching, and every reply names what you have selected, so "fix this hole" works. Each of those servers makes a token at launch and writes it to a file only you can read (`<app data>/agent-token-<port>`, or `~/.loadpath/agent-token-<port>` for `loadpath serve`); `loadpath mcp` reads it from there (or, if the file went missing, from a socket beside it that only you can open), and nothing without it can connect. If an agent still cannot connect, `loadpath doctor` names what is listening and the fix, usually Reconnect Agents in the app's menu. Being always on costs no safety: only processes on this computer can reach the port, only one that can read your token file gets in, and web pages are turned away by the Origin check. Tool behaviour, safety hints and selectors are covered in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Install the skill

The `loadpath-fea` skill teaches an assistant how to set up, run and report a study, and what Loadpath can't do yet. It comes as a plugin that also registers the MCP server, so you need no `mcp setup` with it. The plugin starts the server as `loadpath`, so put the command on your PATH first (Install Command Line Tool, above). From a source checkout, link the CLI instead:

```sh
ln -s "$PWD/apps/cli/bin/loadpath.js" ~/.local/bin/loadpath   # any folder on your PATH
```

In Claude Code:

```sh
claude plugin marketplace add Graydyne/loadpath
claude plugin install loadpath@loadpath
```

or, in a session, `/plugin marketplace add Graydyne/loadpath` and then `/plugin install loadpath@loadpath`. Third-party marketplaces do not update on their own: `claude plugin update loadpath@loadpath` picks up a new version.

In Cursor, add `https://github.com/Graydyne/loadpath` as a plugin marketplace (`cursor-agent plugin marketplace add https://github.com/Graydyne/loadpath`, or, for a team, Dashboard → Settings → Plugins → Import), then install Loadpath from it.

Other agents can read the skill straight from [skills/loadpath-fea](skills/loadpath-fea/SKILL.md); with only the MCP server, its `skill_reference` tool serves the same playbook.

## Verification

<!-- verification:start -->

**74 of 74 cases pass; 3 known failures (run, graded and explained); 8 more pending (written down before the features they need).** Every case runs through the product path (STEP import, commands, `study.run`, `results.probe`) and is compared with a closed-form solution or a published benchmark value (displacement, frequency and buckling factor within 2 %, stress within 5 %, a stress read from a design chart within 10 %) or, for the `ccx-*` cases, with the reference results of CalculiX's own test decks (within 3 %); the equilibrium check must pass. A known failure runs and is published with its numbers, but misses its reference for a reason given in the report, graded by how many tolerances it is off. Tier 3 cross-checks against an independent CalculiX deck: 4 of 4 pass. CalculiX's own test decks run with Loadpath's ccx: 14 of 14 match their reference results. Full tables, mesh sizes and sources: [benchmarks/REPORT.md](benchmarks/REPORT.md). Run it with `bun run bench`.

| Case                                                                                  | Result                                                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Bar in axial tension                                                                  | pass                                                                                       |
| Bar with fixed ends heated uniformly                                                  | pass                                                                                       |
| Bar in tension, two halves joined by a spring                                         | pass                                                                                       |
| Bonded steel and aluminium strips in axial tension                                    | pass                                                                                       |
| One M12 bolt between stiff blocks, pulled along its axis                              | pass                                                                                       |
| Four M8 bolts on an 80 mm square under a moment                                       | pass                                                                                       |
| Lap joint, one M10 bolt in shear                                                      | pass                                                                                       |
| Tee bolted to a base by two M8 bolts, pulled along their axes                         | pass                                                                                       |
| Cantilever under an end load                                                          | pass                                                                                       |
| First natural frequency of a cantilever                                               | pass                                                                                       |
| Cantilever under its own weight                                                       | pass                                                                                       |
| Cantilever cut in two and tied across a gap, meshes that do not match                 | pass                                                                                       |
| First natural frequency of a clamped square plate                                     | pass                                                                                       |
| A steel block pressed onto another through frictionless contact                       | pass                                                                                       |
| Two blocks in contact pulled apart: the interface opens                               | pass                                                                                       |
| Contact patch test: uniform pressure across two meshes that do not match              | pass                                                                                       |
| Thick curved bar in pure bending (Winkler)                                            | pass                                                                                       |
| Thick cylinder with a radial temperature gradient                                     | pass                                                                                       |
| Conduction through a thick cylinder wall                                              | pass                                                                                       |
| Deep cantilever with an end load                                                      | pass                                                                                       |
| Large-deflection cantilever (Bisshopp–Drucker elastica)                               | pass                                                                                       |
| A linear run that turns far is told to use large deformation                          | pass                                                                                       |
| Torsion of an elliptic shaft                                                          | pass                                                                                       |
| Euler buckling of a column                                                            | pass                                                                                       |
| Fatigue safety factor with a mean stress (modified Goodman)                           | pass                                                                                       |
| Fatigue life from a handbook curve with its own mean stress (R = 0)                   | pass                                                                                       |
| Miner's rule over a block spectrum                                                    | pass                                                                                       |
| Fatigue life of a polished specimen under fully reversed load                         | pass                                                                                       |
| Pin fin with convection                                                               | pass                                                                                       |
| First natural frequency of a free beam                                                | pass                                                                                       |
| A clamped block held by friction below the slip limit                                 | pass                                                                                       |
| A clamped block pushed past the friction limit slides, and the run says so            | pass                                                                                       |
| Slip onset: 5 % above the friction limit the block slides                             | pass                                                                                       |
| Slip onset: 5 % below the friction limit the block holds                              | pass                                                                                       |
| Thick-walled cylinder under internal pressure (Lamé)                                  | pass                                                                                       |
| Slender cantilever under self-weight                                                  | pass                                                                                       |
| Lumped body cooling by convection                                                     | pass                                                                                       |
| Constant-stress patch test, three pressures                                           | pass                                                                                       |
| Conduction through a plane wall                                                       | pass                                                                                       |
| Bar pulled past yield on the library's 2024-T3 curve (Ramberg–Osgood)                 | pass                                                                                       |
| Perfectly plastic bar loaded past its limit load                                      | pass                                                                                       |
| Bar pulled past yield and let go (bilinear hardening)                                 | pass                                                                                       |
| Cantilever's fully plastic moment (Mp = σy Z)                                         | known failure, grade B                                                                     |
| Thick cylinder under internal pressure, fully plastic (Hill, Prager–Hodge)            | pass                                                                                       |
| Plate with a central hole in tension (stress concentration)                           | pass                                                                                       |
| Plate with a central hole in tension, uniform mesh (error estimate peak)              | pass                                                                                       |
| Preloaded bolt through bonded plates: separation is not judged                        | pass                                                                                       |
| Preloaded bolt clamping two plates, no external load                                  | pass                                                                                       |
| Preloaded bolt with a tensile service load                                            | pass                                                                                       |
| Preloaded joint just below its separation load                                        | pass                                                                                       |
| Preloaded joint pulled past its separation load                                       | pass                                                                                       |
| Preloaded bolt along no global axis, sheared                                          | pass                                                                                       |
| Rotating annular disc                                                                 | pending (a centrifugal load)                                                               |
| Semi-infinite solid with a sudden surface temperature                                 | pass                                                                                       |
| Stepped round bar in tension, shoulder fillet (Peterson)                              | known failure, grade A                                                                     |
| Bar in axial tension, made of two bonded halves                                       | pass                                                                                       |
| Bar in axial tension, two halves bonded across a 0.1 mm gap                           | pass                                                                                       |
| Block on a torsion spring, turned by a couple                                         | pass                                                                                       |
| Buckling of a simply supported plate in compression                                   | pending (a support on an edge line, or shell elements)                                     |
| Simply supported square plate under uniform pressure                                  | pass                                                                                       |
| Two touching blocks left free: each carries its own load, and the overlap is reported | pass                                                                                       |
| A steel block with an aluminium block bonded on top, pressed down                     | pass                                                                                       |
| Thick-walled sphere under internal pressure                                           | pass                                                                                       |
| Torsion of a circular shaft                                                           | pass                                                                                       |
| Two cantilevers whose tips a rigid link joins                                         | pass                                                                                       |
| Cattaneo–Mindlin partial slip of a sphere pressed then pushed sideways                | pending (loads applied in sequence (assemblies spec 09))                                   |
| code_aster SSLV04: hollow cylinder, plane stress                                      | pass                                                                                       |
| code_aster SSLV100: hollow cylinder, plane strain                                     | pass                                                                                       |
| Hertz contact: a steel cylinder pressed on a steel flat in plane strain               | pass                                                                                       |
| Hertz contact: a steel sphere pressed on a steel flat                                 | pass                                                                                       |
| MacNeal–Harder curved cantilever                                                      | pass                                                                                       |
| MacNeal–Harder patch test for solids                                                  | pending (a support that prescribes a displacement)                                         |
| MacNeal–Harder straight cantilever: extension and bending                             | pass                                                                                       |
| MacNeal–Harder straight cantilever: twist                                             | known failure, grade B                                                                     |
| MacNeal–Harder thick-walled cylinder, ν = 0.49                                        | pass                                                                                       |
| MacNeal–Harder thick-walled cylinder, ν = 0.4999                                      | pass                                                                                       |
| MacNeal–Harder twisted cantilever, tip load along the root's width                    | pass                                                                                       |
| MacNeal–Harder twisted cantilever, tip load across the root's width                   | pass                                                                                       |
| NAFEMS LE1: elliptic membrane                                                         | pass                                                                                       |
| NAFEMS LE10: thick plate under pressure                                               | pending (a support that holds chosen displacement components, and a support on an edge)    |
| NAFEMS LE11: solid cylinder, taper and sphere under temperature                       | pending (a prescribed temperature field (a formula in x, y, z) for a thermal stress study) |
| NAFEMS LE2: cylindrical shell patch test                                              | pending (shell elements and an edge moment load)                                           |
| NAFEMS LE3: hemisphere under point loads                                              | pending (shell elements and point loads)                                                   |
| CalculiX test beam under tip shear                                                    | pass                                                                                       |
| CalculiX test beam under end tension                                                  | pass                                                                                       |

<!-- verification:end -->

The SimJEB bracket results in [benchmarks/REPORT.md](benchmarks/REPORT.md) come from a separate,
opt-in step that `bun run bench` never runs. SimJEB's CAD files are licensed by GrabCAD for
non-commercial use only: read the [dataset's licence](https://doi.org/10.7910/DVN/XFUWJG) and
accept it before you run `bun run bench:simjeb --accept-simjeb-licence`, which downloads them.

How the solver, mesh, stress averaging, load distribution, singularity check and safety factor
work, and why a number may differ from another tool's: [docs/RESULTS-METHOD.md](docs/RESULTS-METHOD.md).

## Agent benchmark

<!-- agent-benchmark:start -->

- **Claude Opus 5.5 (claude-opus-5-5) as a Claude Code subagent, run as `claude` (2026-12-09): passed all 44 tasks it was given (the other 16 of today's 60 were not run), flagged all 6 traps among them, 0 confident wrong answers, 1 setup error caught before solving, 0 human interventions, 239 tool calls, 1086 s solving, 71 s per task (median).** Its agents were shown the task names, and names such as `trap-unit-slip` give a trap away, so its trap results were not blind. It was graded on 2026-12-09 against the answer keys of that day. The answers and studies it was graded from were not kept, so it cannot be graded again against today's keys.
- **GPT-6.2-sol (xhigh reasoning) via Codex CLI 0.174.0, run as `codex` (2026-12-09): passed all 44 tasks it was given (the other 16 of today's 60 were not run), flagged all 6 traps among them, 0 confident wrong answers, 1 setup error caught before solving, 0 human interventions, 394 tool calls, 699 s solving, 52 s per task (median).** Its agents were shown the task names, and names such as `trap-unit-slip` give a trap away, so its trap results were not blind. It was graded on 2026-12-09 against the answer keys of that day. The answers and studies it was graded from were not kept, so it cannot be graded again against today's keys.
- **Scripted reference solution (2026-12-31): passed all 60 tasks, 195 tool calls, 647 s solving.**

Each of the 60 tasks is a plain-English engineering request done end to end through Loadpath's MCP server and graded from the run record, never from the agent's wording. What each number means, every task and how to run your own agent: [evals/REPORT.md](evals/REPORT.md).

<!-- agent-benchmark:end -->

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) for setup and the checks every change must pass, and read the [code of conduct](CODE_OF_CONDUCT.md). Issues labelled [good first issue](https://github.com/Graydyne/loadpath/labels/good%20first%20issue) are a good place to begin. The design and engineering rules are in [docs/DESIGN.md](docs/DESIGN.md), [docs/EFFECT.md](docs/EFFECT.md) and [docs/CLEAN-ROOM.md](docs/CLEAN-ROOM.md).

## License

Loadpath is made by [Graydyne](https://graydyne.com), which builds precision robot parts. It is dual-licensed under [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option. Bundled tools (CalculiX, Gmsh, PaStiX) keep their own licences, listed in [ATTRIBUTION.md](ATTRIBUTION.md). SolidWorks is a trademark of Dassault Systèmes; Loadpath is not affiliated with or endorsed by Dassault Systèmes.
