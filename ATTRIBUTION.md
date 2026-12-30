# Attribution

Third-party design and code that Loadpath adapts or ships. Each is used under its licence; the
copyright notices are reproduced here as the licences require.

## Asset register

Every file in the repository that is not code (pictures, icons, fonts, CAD parts, solver decks
and output, example studies), every source the material library cites and every benchmark
case's reference has an entry here: where it came from, its licence and who made it.
`test/attribution.test.ts` fails on an asset with no entry, on an entry missing its source,
licence or author, and on an entry that matches nothing. "Made for Loadpath" means it was made in
this repository, by its contributors or their tools, and is under the repository's licence (MIT
OR Apache-2.0). A file may match several entries; one is enough. Patterns take `*` within a
folder, `**` across folders and `{a,b}` for alternatives.

- `apps/web/public/brand/*`, `apps/desktop/build/icon.*`
  - Source: Written by `packaging/brand/generate.ts` from the mark geometry in `packages/brand` and
    the colour tokens in `apps/web/src/styles.css`
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `apps/desktop/build/background*.png`, `packaging/brand/dmg-background.svg`
  - Source: The DMG window artwork, written by `packaging/brand/dmg-background.ts`; its text is set
    in Inter and Geist Mono (see Inter and Geist Mono below)
  - Licence: MIT OR Apache-2.0; the fonts OFL 1.1
  - Author: made for Loadpath
- `apps/web/src/assets/logos/*.svg`, `docs/hero/src/assets/claude-code.svg`
  - Source: https://svgl.app, unaltered (see Third-party logos below)
  - Licence: trademarks of their owners, used to name the clients Loadpath works with
  - Author: Anthropic, OpenAI, Anysphere, Google
- `docs/images/features/*.svg`
  - Source: lucide icons `bot`, `wifi-off`, `file-text`, `list-tree`, `shield-check` and `gauge`,
    stroke colour set for the README
  - Licence: ISC
  - Author: Lucide Icons and Contributors
- `docs/images/download-macos-*.svg`
  - Source: The README's download button, written by `docs/hero/scripts/download-button.mjs`, with
    lucide's `laptop` icon
  - Licence: MIT OR Apache-2.0; the icon ISC
  - Author: made for Loadpath; the icon Lucide Icons and Contributors
- `docs/diagrams/how-it-works.mmd`, `docs/images/how-it-works-*.svg`
  - Source: The README diagram's Mermaid source, rendered by `scripts/diagrams.ts` with pele
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `docs/images/demo-*`, `docs/images/hero-*`, `docs/images/social-preview.png`
  - Source: Built and filmed from `docs/hero` (its README), with the Stageshow kit and pictures of
    the part drawn by Loadpath's headless renderer; the Claude Code window in them is drawn to look
    like Claude Code's terminal
  - Licence: MIT OR Apache-2.0; the kit MIT
  - Author: made for Loadpath
- `docs/hero/src/render/**`, `docs/hero/src/link/render/**`
  - Source: Loadpath's headless renderer, run on `examples/l-bracket.step` and
    `examples/robot-arm-link.loadpath.json` by `docs/hero/scripts/real/`
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `docs/images/real-run*`, `docs/images/tour/*`
  - Source: Screen recordings of Loadpath with an agent at the controls, made by
    `scripts/record-demo.ts` (the tour from `scripts/demo-tour/`)
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `examples/*.step`, `examples/rematch/*.step`
  - Source: Written by `examples/make_parts.py` with Gmsh's OpenCASCADE kernel
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `examples/robot-arm-link.loadpath.json`
  - Source: The sample study for `examples/robot-arm-link.step`, saved by Loadpath
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `examples/standards/loadpath.standards.json`
  - Source: The example company standards file
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `benchmarks/cases/*/part.step`
  - Source: Written by `benchmarks/geometry/make_geometry.py`; the dimensions are those of the
    problems the cases cite
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `packages/mesher-gmsh/test/fixtures/*.step`
  - Source: Written by `packages/mesher-gmsh/test/fixtures/make_fixtures.py`
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `apps/server/test/fixtures/*.step`
  - Source: Written by `apps/server/test/fixtures/make_fixtures.py`
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `apps/cli/test/fixtures/cantilever-in-metres.step`
  - Source: Origin unknown, to be confirmed. The 100 mm cantilever with its lengths in metres; its
    header matches the repository's Gmsh generators (OpenCASCADE writer, fixed 2026-01-01
    timestamp), but no script here writes it. Added in the initial import
  - Licence: to be confirmed
  - Author: origin unknown, to be confirmed
- `packages/solver-calculix/test/deck-kinds.inp`
  - Source: The deck writer's golden output, every load and support kind
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `packages/solver-calculix/test/fixtures/*`
  - Source: Output files of CalculiX 2.24 runs, kept as input for the readers' tests (contact in
    `88bc5f1`, ties in `2d3c2c6`); the decks that produced them are not kept
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath, by CalculiX
- `benchmarks/spikes/assemblies/*/*.inp`
  - Source: Written by `benchmarks/spikes/assemblies/make_decks.py`
  - Licence: MIT OR Apache-2.0
  - Author: made for Loadpath
- `packages/viewport/scripts/fonts/Geist-Variable.ttf`
  - Source: The `geist` npm package 1.9.2, unmodified (see Geist and Geist Mono below)
  - Licence: OFL 1.1
  - Author: Vercel, with basement.studio
- `benchmarks/cases/code-aster-sslv04/case.json`
  - Source: Reference value from the code_aster validation manual V3.04.004, SSLV04, §2.1 (EDF R&D,
    2017); the number is cited, no text copied
  - Licence: the manual is under the GNU FDL; a cited value is a fact
  - Author: EDF R&D
- `benchmarks/cases/code-aster-sslv100/case.json`
  - Source: Reference value from the code_aster validation manual V3.04.100, SSLV100, §2.1 (EDF
    R&D, 2017); the number is cited, no text copied
  - Licence: the manual is under the GNU FDL; a cited value is a fact
  - Author: EDF R&D
- `benchmarks/cases/nafems-le1/case.json`
  - Source: Reference value from NAFEMS, The Standard NAFEMS Benchmarks, TNSB Rev. 3 (1990), test
    LE1, as reproduced in the Abaqus Benchmarks Guide §4.2.1 and COMSOL's elliptic_membrane model;
    the number is cited
  - Licence: a cited value is a fact; the document is not redistributed
  - Author: NAFEMS
- `benchmarks/cases/{nafems-le2,nafems-le3,nafems-le10,nafems-le11}/case.json`
  - Source: Reference values from NAFEMS, The Standard NAFEMS Benchmarks, TNSB Rev. 3 (1990),
    tests LE2, LE3, LE10 and LE11, as reproduced in the Abaqus Benchmarks Guide §4.2; the numbers
    are cited, the problems described in our own words
  - Licence: a cited value is a fact; the document is not redistributed
  - Author: NAFEMS
- `benchmarks/cases/{mh-straight-beam,mh-straight-beam-twist,mh-curved-beam}/case.json`,
  `benchmarks/cases/{mh-twisted-beam-y,mh-twisted-beam-z,mh-patch-test}/case.json`,
  `benchmarks/cases/{mh-thick-cylinder-49,mh-thick-cylinder-4999}/case.json`
  - Source: Reference values from R. H. MacNeal and R. L. Harder, A proposed standard set of
    problems to test finite element accuracy, Finite Elements in Analysis and Design 1 (1985)
    3–20; the numbers are cited, the problems described in our own words
  - Licence: a cited value is a fact; the paper is not redistributed
  - Author: R. H. MacNeal and R. L. Harder
- `benchmarks/cases/ccx-beam-*/case.json`
  - Source: Reference results of the CalculiX 2.24 test suite decks `beam20p` and `beampset`,
    downloaded at run time from https://www.dhondt.de/ccx_2.24.test.tar.bz2
    (`benchmarks/src/calculix-tests.ts`); nothing from the suite is committed
  - Licence: GPL (CalculiX's), not redistributed
  - Author: Guido Dhondt
- `benchmarks/cases/{axial-bar,bar-spring-series,bimetal-bar,bolt-axial-stiffness}/case.json`,
  `benchmarks/cases/{bolt-pattern,bolted-lap-shear,bolted-tee-pull}/case.json`,
  `benchmarks/cases/{cantilever-end-load,cantilever-natural-frequency}/case.json`,
  `benchmarks/cases/{cantilever-self-weight,cantilever-tied-incompatible}/case.json`,
  `benchmarks/cases/{cattaneo-mindlin-partial-slip,contact-blocks-compressed}/case.json`,
  `benchmarks/cases/{contact-blocks-opening,contact-patch-test,deep-beam-end-load}/case.json`,
  `benchmarks/cases/{elliptic-shaft-torsion,euler-buckling,friction-block-hold}/case.json`,
  `benchmarks/cases/{fatigue-goodman-mean-stress,fatigue-handbook-mean-stress}/case.json`,
  `benchmarks/cases/{fatigue-miner-spectrum,fatigue-reversed-specimen}/case.json`,
  `benchmarks/cases/{friction-block-slip,friction-onset-above,friction-onset-below}/case.json`,
  `benchmarks/cases/{hertz-cylinder-flat,hertz-sphere-flat,lame-cylinder}/case.json`,
  `benchmarks/cases/{long-beam-self-weight,plate-hole-kt,plate-hole-kt-peak}/case.json`,
  `benchmarks/cases/{split-bar-bonded,split-bar-tied,spring-torsion}/case.json`,
  `benchmarks/cases/{ss-plate-pressure,stacked-blocks-free}/case.json`,
  `benchmarks/cases/{stacked-blocks-two-materials,thick-sphere,torsion-shaft}/case.json`,
  `benchmarks/cases/{two-cantilevers-rigid-link}/case.json`,
  `benchmarks/cases/{preloaded-bolt-bonded,preloaded-bolt-holds,preloaded-bolt-loaded}/case.json`,
  `benchmarks/cases/{preloaded-bolt-near-separation,preloaded-bolt-separates}/case.json`,
  `benchmarks/cases/{preloaded-bolt-skew}/case.json`,
  `benchmarks/cases/{clamped-plate-frequency,curved-bar-bending,free-free-beam}/case.json`,
  `benchmarks/cases/{patch-test-block,rotating-disc,shoulder-fillet-kt}/case.json`,
  `benchmarks/cases/{ss-plate-buckling}/case.json`,
  `benchmarks/cases/{plane-wall-conduction,cylinder-wall-conduction,fin-convection}/case.json`,
  `benchmarks/cases/{lumped-cooling,semi-infinite-step}/case.json`,
  `benchmarks/cases/{bar-fixed-ends-thermal,cylinder-radial-gradient}/case.json`,
  `benchmarks/cases/{plastic-bar-tension,plastic-bar-limit,plastic-cylinder-limit}/case.json`,
  `benchmarks/cases/{plastic-cantilever-collapse,elastica-cantilever}/case.json`,
  `benchmarks/cases/{elastica-linear-flagged,plastic-bar-library-curve}/case.json`
  - Source: Closed forms in `benchmarks/src/formulas.ts`, each naming where it comes from:
    Timoshenko & Gere (Mechanics of Materials; Theory of Elastic Stability), Timoshenko & Goodier
    (Theory of Elasticity), Timoshenko & Woinowsky-Krieger (Theory of Plates and Shells), K. L.
    Johnson (Contact Mechanics), Boresi and Schmidt (Advanced Mechanics of Materials), A. W. Leissa
    (Vibration of Plates), Zienkiewicz and Taylor (The Finite Element Method), W. D. Pilkey
    (Formulas for Stress, Strain, and Structural Matrices), Budynas and Nisbett (Shigley's Mechanical Engineering Design, the
    joint constant), R. D. Mindlin (1949), Blevins (Formulas for Natural Frequency and
    Mode Shape), Pilkey & Pilkey (Peterson's Stress Concentration Factors), Roark's Formulas for
    Stress and Strain, Incropera, DeWitt, Bergman and Lavine (Fundamentals of Heat and Mass
    Transfer), Ramberg and Osgood (NACA TN 902), or plain statics
  - Licence: formulas are facts, cited; no text, table or figure copied
  - Author: the authors named
- `material-source:mil-hdbk-5j`, `material-source:qq-a-200-9d`, `material-source:nist-cryo`
  - Source: MIL-HDBK-5J (U.S. Department of Defense, 2003, Distribution Statement A), Federal
    Specification QQ-A-200/9D (General Services Administration, 1983) and the NIST cryogenic
    material properties database; values cited with their table, and MIL-HDBK-5J's typical
    stress-strain curves as the Ramberg-Osgood exponent and yield each figure gives
    (`packages/contracts/src/material-sources.ts`)
  - Licence: U.S. government works, public release; values cited as facts
  - Author: U.S. DoD, GSA, NIST
- `material-source:astm-a36`, `material-source:astm-a48`, `material-source:astm-a500`,
  `material-source:astm-a572`, `material-source:astm-a992`
  - Source: ASTM specified minimums, quoted as facts with the clause they come from
  - Licence: the standards are ASTM's copyright and are not redistributed; values cited as facts
  - Author: ASTM International
- `material-source:shigley-10`
  - Source: Budynas and Nisbett, Shigley's Mechanical Engineering Design, 10th ed. (McGraw-Hill,
    2015), Appendix A, cited by table
  - Licence: values cited as facts; no table copied whole
  - Author: R. G. Budynas, J. K. Nisbett
- `material-source:alcoa-6063`, `material-source:rolled-alloys-410`,
  `material-source:rolled-alloys-2205`
  - Source: Producers' published datasheets: Alcoa's 6063 (2002) and Rolled Alloys' 410 and 2205
  - Licence: values cited as facts; the datasheets are not redistributed
  - Author: Alcoa, Rolled Alloys
- `material-source:upmet-410`, `material-source:alleima-saf-2205`
  - Source: Producers' and suppliers' published datasheets: United Performance Metals' 410 and
    Alleima's SAF 2205 (specific heat)
  - Licence: values cited as facts; the datasheets are not redistributed
  - Author: United Performance Metals, Alleima
- `material-source:ductile-iron-data`, `material-source:copper-org`
  - Source: Ductile Iron Data for Design Engineers (Rio Tinto Iron & Titanium, 1990, published free
    by the Ductile Iron Society) and the Copper Development Association's alloy pages
  - Licence: values cited as facts; not redistributed
  - Author: Rio Tinto Iron & Titanium, Copper Development Association
- `material-source:song-2017`
  - Source: Song et al., Measurements of the mechanical response of unidirectional 3D-printed PLA,
    Materials & Design 123 (2017), accepted manuscript
  - Licence: open access; values cited as facts
  - Author: Y. Song et al.
- `material-source:filament-datasheets`
  - Source: Origin unknown, to be confirmed. Manufacturers' FDM filament and PA12 powder datasheets
    in general (e.g. Prusament, HP, EOS), carried over from Loadpath's first material table; which
    datasheet gave each value is not recorded
  - Licence: to be confirmed
  - Author: origin unknown, to be confirmed

## Pascal Editor

- Source: https://github.com/pascalorg/editor, `packages/viewer/src/ui/theme.css` and the
  floating dock, view toolbar and panel patterns of the editor shell.
- Used in: `apps/web/src/styles.css` (the Graphite token hues, the `.float` and `.dock`
  surfaces) and the layout of `apps/web/src/components/shell` and `viewport/ViewToolbar.tsx`.
  Values were adapted, not copied file for file.
- Also adapted: the agent distribution of `packages/cli` (`pascal mcp setup <client>`), the
  `skills/` plugin layout (`.claude-plugin`, `.cursor-plugin`, `.mcp.json`) and the tool
  annotation justifications and policy tests of `plugin-evals/` and `scripts/`, rewritten as
  `loadpath mcp setup` (`apps/cli/src/mcp-clients.ts`), `skills/`,
  `packages/mcp/tool-annotations.json` and `packages/mcp/scripts/validate-skills.ts`.
- Also adapted: the autosave wipe guard and exit-flush decision of
  `packages/editor/src/hooks/use-auto-save.ts` (`isSuspiciousNodeDrop`, `decideExitFlush`), as
  the recovery copy's write decision in `packages/session-core/src/recovery.ts`; and the
  pass/warn/fail checks of `packages/cli/src/diagnostics.ts`, as `loadpath doctor`
  (`apps/cli/src/commands/doctor.ts`).
- Licence: MIT, Copyright (c) 2026 Pascal Group Inc.

## CadQuery

- Source: https://github.com/CadQuery/cadquery, `cadquery/selectors.py` (string selector syntax).
- Adapted: the selector string grammar and its semantics (direction, index, type and boolean
  selectors), re-implemented in TypeScript in `packages/contracts/src/selector-grammar.ts` and
  `packages/study/src/face-expression.ts`. No code copied.
- Licence: Apache-2.0, copyright the CadQuery developers.

## build123d

- Source: https://github.com/gumyr/build123d, `src/build123d/topology/shape_core.py`
  (`ShapeList.filter_by`, `group_by`, `sort_by`, `topo_distance_to`), `build_enums.py`
  (`Convexity`) and `build_common.py` (`PolarLocations`, `GridLocations`).
- Adapted: the ideas of grouping faces by a rounded measure, classifying by convexity, walking
  rings of faces by topological distance and polar and grid patterns, inverted into feature
  recognition in `packages/study/src/recognise.ts` and named in `group-words.ts` and
  `face-roles.ts`. No code copied; see `docs/exemplars/build123d-naming.md`.
- Licence: Apache-2.0, copyright the build123d developers.

## loading-dev

- Source: https://github.com/jakubkrehel/loading (npm `loading-dev`, 0.3.8), the `Arc` and `Steps`
  indicators, used as a dependency (no code copied).
- Used in: `apps/web/src/components/ui/spinner.tsx` (the one spinner) and
  `apps/web/src/components/ui/run-stages.tsx` (the run's stages).
- Licence: MIT, Copyright (c) 2026 Jakub Krehel.

## opencode

- Source: https://github.com/anomalyco/opencode (commit `6e2ed79`), desktop and ui packages.
- Adapted: the hidden title bar and traffic-light placement (`apps/desktop/src/chrome.ts`), the
  drag-region rule (`apps/web/src/styles.css`), the dark ring-and-highlight elevation, the
  hover-reveal scrollbar and the tooltip timing. Values and patterns, rewritten for this code.
- Licence: MIT, copyright the opencode authors.

## Monocode

- Source: https://github.com/hardbeat920/monocode (commit `09d0443`).
- Adapted: the 78px traffic-light spacer, the 6 / 10 / 10% alpha state ramp, status in the tree
  row's icon slot and the running-word shimmer. Values and patterns, rewritten for this code.
- Licence: MIT, copyright the Monocode authors.

## Diffusion Studio editor

- Source: https://github.com/diffusionstudio/editor (commit `af570c1`).
- Values and patterns only, no code: the inline progress row, the scrubbable number field with
  modifiers, single-row inspector controls and hide-instead-of-quit during long work. Licence
  MPL-2.0; because no file was copied, none of Loadpath's files carry MPL terms.

## Excalidraw

- Source: https://github.com/excalidraw/excalidraw (commit `c22fb79`).
- Interaction patterns only, no code: how history, context menus, the help dialog and the empty
  canvas behave, read for `docs/exemplars/excalidraw-penpot-ui.md`. Licence MIT, copyright the
  Excalidraw authors.

## Penpot

- Source: https://github.com/penpot/penpot (commit `d31e951`).
- Interaction patterns only, no code: the history panel and one undo step per drag, read for
  `docs/exemplars/excalidraw-penpot-ui.md`. Licence MPL-2.0; because no file was copied, none of
  Loadpath's files carry MPL terms.

## Geist and Geist Mono

- Source: the variable font `dist/fonts/geist-sans/Geist-Variable.ttf` from the `geist` npm
  package 1.9.2, unmodified (the same file as the https://github.com/vercel/geist-font `v1.9.2`
  release), committed with the package's `LICENSE.txt` in `packages/viewport/scripts/fonts/`;
  `gen-font.py` checks its SHA-256. The renderer draws numbers in Geist with tabular figures, as
  the app does; it bakes no Geist Mono.
- Shipped in: the headless renderer's atlases, rasterised from that file by
  `packages/viewport/scripts/gen-font.py` into `packages/viewport/src/headless/generated/fonts.ts`.
  The TTF is in the repo, for the generator, but not in the app.
- Licence: SIL Open Font License 1.1, Copyright (c) 2023 Vercel, in collaboration with
  basement.studio; the generator copies the full text to
  `packages/viewport/src/headless/generated/Geist-OFL.txt`, and the app bundle ships it.

The MIT licence text: Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal in the Software
without restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions: The above copyright notice and
this permission notice shall be included in all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Stageshow

- Source: the stageshow skill's kit (`kit/`) and filming scripts, by Benji Taylor.
- Used in: `docs/hero/kit/` and the film scripts in `docs/hero/scripts/`, vendored unchanged
  except that the kit's bundled third-party logo set is left out. They build and film the README
  demo; nothing in the app or the packages uses them.
- Licence: MIT, Copyright (c) 2026 Benji Taylor (`docs/hero/kit/LICENSE`).

## Third-party logos

- Source: https://svgl.app (its API, `api.svgl.app`), which hosts the logos; the brands own them.
- Used in: `apps/web/src/assets/logos/` and the `LOGOS` table in
  `apps/web/src/components/icon/logos.ts`: Claude Code, Claude, Codex (light and dark), Cursor
  (light and dark) and Gemini. They identify the agent clients Loadpath works with, next to their
  names, in the Connect your agent dialog and the activity feed. They are not altered or recoloured.
- Also used in: `docs/hero/src/assets/claude-code.svg`, a copy of the Claude Code logo, in the
  README demo's Claude Code window.
- The logos are trademarks of their owners: Anthropic (Claude, Claude Code), OpenAI (Codex),
  Anysphere (Cursor) and Google (Gemini). Their use does not imply endorsement.

## lucide

- Source: https://lucide.dev (npm `lucide-react`), the app's icon set, shipped as a dependency.
- Loadpath's own glyphs in `apps/web/src/components/icon/glyphs.ts` are drawn for this project on
  lucide's published grid and stroke rules and rendered with its `createLucideIcon`; no lucide icon
  is copied into them.
- Licence: ISC, Copyright (c) 2026 Lucide Icons and Contributors; the icons derived from Feather
  are MIT, as lucide's licence lists them.

## docx

- Source: https://github.com/dolanmiu/docx (npm `docx`), shipped as a dependency of
  `packages/report`, which writes the Word report with it (`packages/report/src/docx.ts`).
- Licence: MIT, Copyright (c) 2016 Dolan Miu.

## Playwright

- Source: https://github.com/microsoft/playwright (npm `playwright-core`), shipped as a dependency
  of `apps/server`, which drives an installed Chrome or Edge to print PDF reports
  (`apps/server/src/pdf.ts`). No browser is bundled.
- Licence: Apache-2.0, Copyright (c) Microsoft Corporation.

## CalculiX, PaStiX and the installers' native tools

- Source: CalculiX 2.24 (https://www.dhondt.de/, `ccx_2.24.src.tar.bz2`) and PaStiX 6.4.0 with
  its SPM library (https://files.inria.fr/pastix/releases/v6/pastix-6.4.0.tar.gz), both pinned by
  sha256 in `scripts/build-ccx-pastix.sh`. dhondt.de replaced its archive on 2026-12-18 with one
  that moves build files and drops `src/BUGS`; what we build and ship is the original.
- Modified: `scripts/patches/ccx-2.24-pastix-ldlt.patch` changes CalculiX's PaStiX binding to
  factor symmetric matrices as LDL^T, and `scripts/patches/pastix-6.4.0-gmres-stall.patch` stops
  PaStiX's GMRES refinement once a restart no longer halves the residual. The build links them
  against conda-forge libraries pinned in `packaging/env/locks/ccx-pastix-<platform>.txt`.
- Shipped: the macOS and Linux installers ship this build (founder decision, 2026-12-07,
  `docs/specs/DECISIONS.md`), with SPOOLES 2.2 linked in as the fallback; the Windows installer
  ships conda-forge's unmodified ccx, which links SPOOLES statically. We have put the question of
  which GPL version CalculiX is under to its author; `PASTIX_LICENCE` in
  `packaging/src/solvers.ts` switches every installer back to conda-forge's ccx if the answer
  requires it. Each installer carries the complete corresponding source of that ccx in
  `tools/licenses/calculix-2.24-pastix/recipe/`: the CalculiX and PaStiX (with SPM) tarballs, the
  build script, both patches and both lock files. `SOURCE-OFFER.txt` says where they are and how
  to rebuild ccx with your own PaStiX and run Loadpath with it (`LOADPATH_CCX`).
- Licences: CalculiX GPL-2.0-only, as its source headers state it ("version 2", no "or later";
  conda-forge's metadata says GPL-2.0-or-later, see `docs/exemplars/freecad-bundle.md`), SPOOLES
  public domain, PaStiX LGPL-3.0-or-later, SPM CeCILL-2.0, and the shared libraries ccx loads:
  Scotch CeCILL-C, hwloc, OpenBLAS and ARPACK BSD-3-Clause, LLVM OpenMP Apache-2.0 with LLVM
  exception, libgfortran and GCC's other runtime libraries GPL-3.0 with the GCC runtime
  exception, except libquadmath, which GCC licenses under LGPL-2.1-or-later (conda-forge's
  `libgcc` package installs it under the package's GPL-3.0 metadata; `FILE_LICENSES` in
  `packaging/src/licenses.ts` credits it separately, with the LGPL-2.1 text), zlib. Every native
  file in an installer, with its licence texts and source, is listed in the installer's
  `THIRD-PARTY-LICENSES.txt` and `tools/licenses/`, written by `packaging/src/licenses.ts`.

## Gmsh

- Source: Gmsh 4.15.2 (https://gmsh.info), conda-forge's unmodified `gmsh` and `python-gmsh`
  packages, installed into `.tools/` by `scripts/setup-tools.sh` and shipped in every installer.
- Used as: the mesher. Loadpath starts a separate Python process whose scripts in
  `packages/mesher-gmsh/python/` call the Gmsh Python API; Loadpath's own code does not link Gmsh.
- Licence: GNU GPL version 2 or later, with an exception from Gmsh's copyright holders that lets
  Gmsh be combined with Netgen, METIS, OpenCASCADE and ParaView under their own licences. The
  installers carry the full text and the source offer (`THIRD-PARTY-LICENSES.txt`,
  `SOURCE-OFFER.txt`); see also `NOTICE`.

## Visual Studio Code

- Source: https://github.com/microsoft/vscode (commit `9a28ebe`),
  `src/vs/workbench/common/editor/editorGroupModel.ts`, `src/vs/workbench/services/history/` and
  `src/vs/workbench/browser/parts/editor/multiEditorTabsControl.ts`.
- Adapted: the editor tab behaviour (open right of the active tab, most-recently-used order on
  close, a bounded stack of recently closed tabs reopened at their old index, the unsaved dot that
  becomes a close button, middle-click close, keyboard and overflow handling), re-implemented in
  `packages/session-core/src/tab-list.ts`, `packages/session-core/src/workspace.ts` and
  `apps/web/src/components/shell/StudyTabs.tsx`. No code copied.
- Licence: MIT, Copyright (c) 2015 - present Microsoft Corporation.

## SolidCraft

- Source: https://github.com/tangency-labs/solidcraft (commit `63cb5ee`), `crates/viewport/src/grid.rs`
  and the engine's `view.rs`, the view navigator, `agent_cursor`, `CommandSpec` and the mouse
  navigation presets. See `docs/exemplars/solidcraft.md`.
- Adapted: the ground grid's spacing, cross-fade, fade-out and line widths
  (`packages/viewport/src/grid.ts`), the view cube's face shading
  (`apps/web/src/components/viewport/view-cube-look.ts`), the agent cursor's look and offsets
  (`apps/web/src/components/viewport/AgentCursor.tsx`), the command registry's shape
  (`apps/web/src/lib/commands.tsx`), the navigation preset list (`apps/web/src/lib/navigation.ts`)
  and the document tab behaviour (`apps/web/src/components/shell/StudyTabs.tsx`). Behaviour and
  values, rewritten in TypeScript; no code copied.
- No SolidCraft name, logo, app icon or icon artwork is shipped. Those are under SolidCraft's
  separate brand licence (`LICENSE-BRAND`) and need its maintainers' written permission. The app
  names SolidCraft only to describe the live link to it.
- Licence: MIT OR Apache-2.0, copyright the SolidCraft contributors.

## t3code

- Source: https://github.com/pingdotgg/t3code (commit `7c6d783`), its desktop build and release
  scripts. See `docs/exemplars/t3code-release.md`.
- Adapted: the DMG plus zip targets, artifact naming, the DMG window size and icon layout, and
  mounting the built DMG to test it (`packaging/src/dmg.ts`, `apps/desktop/package.json`,
  `.github/workflows/installers.yml`). Values and patterns, written from electron-builder's docs;
  no code copied.
- Licence: MIT, Copyright (c) 2026 T3 Tools Inc.

## Inter and Geist Mono

- Source: the `@fontsource-variable/inter` and `@fontsource-variable/geist-mono` npm packages
  (5.3.0), shipped unmodified in the web and desktop app's bundle, and used to set the DMG
  background's text (`packaging/brand/dmg-background.ts`).
- Licence: SIL Open Font License 1.1. Inter: Copyright 2016 The Inter Project Authors. Geist Mono:
  Copyright 2024 The Geist Project Authors. The installers' licence notices carry the full text.

## Material data sources

- Used in: `packages/contracts/src/material-rows*.ts`. Every library value names its source and the
  table, figure or panel it comes from (`packages/contracts/src/material-sources.ts`). Values are
  facts restated with their citation; no table, figure or document is redistributed.
- Sources: MIL-HDBK-5J (U.S. Department of Defense, 2003, Distribution Statement A: public
  release), Federal Specification QQ-A-200/9D, the NIST cryogenic material properties database,
  ASTM specified minimums (A36, A48, A500, A572, A992), Shigley's Mechanical Engineering Design
  (10th ed., Appendix A), the Copper Development Association's alloy data, Ductile Iron Data for
  Design Engineers, Alcoa's 6063 datasheet, Rolled Alloys' 410 and 2205 datasheets, and Song et
  al. 2017 (open access).
- Not used: MMPDS, MatWeb, ASM handbooks, Wikipedia or any commercial analysis tool's library
  (spec `docs/specs/loads-elements-results/50-material-library-breadth.md`).
