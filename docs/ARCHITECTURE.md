# Loadpath architecture contract

This file is the contract between packages. Product intent lives in `docs/PRD.md`. If code and
this file disagree, fix one of them in the same change. Every package owner reads this first.

## Ground rules (all packages)

- TypeScript strict (`tsconfig.base.json`: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
  No `any`, no non-null assertions. ESM only. Node 24.
- **Parse at the boundary, pass typed data inside.** Every external input (command JSON, files,
  solver output, Python helper output) is decoded with Effect `Schema` once. Inside, use branded
  types (`Newtons`, `Millimetres`, `Megapascals`, `FaceId`, …) so unit mix-ups do not compile.
- Errors are values: `{ code, message, fix }`. `message` says what went wrong in plain words,
  `fix` says what to do next, written so an AI agent can act on it. Never throw strings.
- Tests at module boundaries (Vitest, `@effect/vitest` for Effect code). A bug fix starts with a
  failing test.
- Before calling work done: `bun run fmt`, `bun run lint`, `bun run typecheck`, `bun run test` from the root
  must pass for your packages.
- Add deps with `bun add <dep>` inside the package's folder, and commit `bun.lock`. If the lock
  conflicts because another agent is installing, wait a few seconds and run `bun install` again.
- Package names: `@loadpath/<dir>`. Each package has `build` (tsc or vite), `typecheck`, `test`.
  Internal packages may export TS source directly (`"exports": {".": "./src/index.ts"}`) to
  avoid build ordering; apps bundle them.

## Native tools

Installed project-locally in `.tools/env` (micromamba, conda-forge). Never assume they are on PATH.
Resolve with this order: env var, then `<repo>/.tools/env/bin/<name>`, then PATH. For `ccx`,
`<repo>/.tools/ccx-pastix/bin/ccx` comes before `.tools/env/bin/ccx` when it exists.
`.tools` is untracked, so a linked git worktree without its own uses the main worktree's, and keeps
its own tracked files such as the mesher helpers (`packaging/src/checkout.ts`; no symlink needed).

| Tool                                            | Env var                 | Default path                  |
| ----------------------------------------------- | ----------------------- | ----------------------------- |
| CalculiX 2.24 with PaStiX (optional, preferred) | `LOADPATH_CCX`          | `.tools/ccx-pastix/bin/ccx`   |
| CalculiX 2.24 (conda-forge)                     | `LOADPATH_CCX`          | `.tools/env/bin/ccx`          |
| Python 3.12 with `gmsh` 4.15 module             | `LOADPATH_PYTHON`       | `.tools/env/bin/python`       |
| gmsh CLI                                        | `LOADPATH_GMSH`         | `.tools/env/bin/gmsh`         |
| Mesher Python helpers (folder)                  | `LOADPATH_GMSH_HELPERS` | `packages/mesher-gmsh/python` |

The conda-forge `ccx` links only SPOOLES and the iterative solvers, which are too slow for the
PRD's 200k-element target. PaStiX is faster and available when you build from source: installers
ship only conda-forge's ccx until CalculiX's GPL-2.0-only headers are clarified against PaStiX's
LGPL-3.0 (`PASTIX_LICENCE` in `packaging/src/solvers.ts`), but building on your own machine is not
distribution. `scripts/setup-tools.sh --with-pastix` (or
`scripts/build-ccx-pastix.sh` alone) builds CalculiX 2.24 from the dhondt.de source with Inria's
PaStiX 6.4.0 (multithreaded direct solver, mixed precision with iterative refinement) into
`.tools/ccx-pastix`; its libraries (Scotch, hwloc, OpenBLAS, ARPACK, SPOOLES) come from
conda-forge and stay inside that folder. The same binary keeps SPOOLES and the iterative solvers.
One patch is applied to CalculiX's PaStiX binding (`scripts/patches/ccx-2.24-pastix-ldlt.patch`):
symmetric stiffness matrices are factored as LDL^T from their lower triangle instead of LU on the
expanded matrix, which halves PaStiX's memory and factor time (`CCX_PASTIX_LU=1` restores LU).
One patch is applied to PaStiX (`scripts/patches/pastix-6.4.0-gmres-stall.patch`): its GMRES
refinement stops once a restart no longer halves the residual. CalculiX asks for 1e-12, below the
floor most stiffness matrices reach after a single-precision factorisation, and unpatched PaStiX
then ran all 50 iterations: half the ccx time of a 377k-element solve
(`packages/solver-calculix/test/pastix-refinement.test.ts` fails if it comes back).
Which solvers a `ccx` binary has is found by running it (`scripts/ccx-solver-probe.sh`), never by
parsing its version string: an unlinked solver makes ccx print `*ERROR ... library is not linked`.

`LOADPATH_GMSH_HELPERS` lets a packaged app (Electron with asar) point the mesher at helper
scripts unpacked outside the archive. Hosts resolve every tool once, at their edge
(`resolveTools` in `@loadpath/tools`; the desktop with its bundle prefix), and pass the paths to
`createSession({ tools })`; the session provides them to the mesher and solver as the `Tools`
service layer. Nothing inside the session reads or writes `process.env`.

Installers ship the tools as a trimmed conda prefix in `<resources>/tools` (`bin/ccx`,
`bin/python`, `bin/gmsh`; on Windows `Library/bin/ccx.exe`, `python.exe`,
`Library/bin/gmsh.exe`) with the helpers in `tools/mesher-gmsh/python`, outside `app.asar`. The
desktop resolves them with `resolveTools` in `packages/tools/src/resolve.ts` (env var first, then that prefix; from the
repo the prefix is `.tools/env`). `packaging/` builds the prefix from per-platform lock files in
`packaging/env/locks/`: it keeps only the native closure of the tools, makes every binary
relocatable, and writes `tools/manifest.json` (versions, sizes, sha256 of every file).
`node packaging/src/verify.ts --solve` proves a bundle with an empty environment. See
[exemplars/freecad-bundle.md](exemplars/freecad-bundle.md).

The Windows bundle builds on any machine (`node packaging/src/build.ts --platform win-64`
installs the lock into `.tools/win-64`; PE files need no relocation). Its ccx is conda-forge's
(SPOOLES and the iterative solvers; no PaStiX on Windows). PE closures include forwarded exports (conda's `libblas.dll`
forwards to `openblas.dll`), and the build fails when a binary names, as a string, a DLL the prefix
has but the bundle lacks (a run-time `LoadLibrary`, as MKL does; the locks pin OpenBLAS).
`packaging/WINDOWS-TEST.md` is the manual check on a Windows PC.

The Linux and Windows installers are packaged on Linux x64 (`canPackage` in
`packaging/src/platform.ts`; Wine makes the NSIS uninstaller). From the Apple-silicon Mac,
`packaging/src/container.ts` runs `release.ts` in an x86-64 Linux container, and
`packaging/src/release-all.ts` makes every installer of a release. `packaging/src/smoke.ts` tests
an installed app through its own `loadpath` command (samples to their pins, report, MCP,
cancellation, leftover processes). [packaging/PLATFORMS.md](../packaging/PLATFORMS.md) is the
support matrix: what each build was tested on, emulated or native.

Every bundled file is traced to the conda package (or source build) that installed it, and its
licence texts, recipe and a source offer go into `tools/licenses` (`packaging/src/licenses.ts`).
`notices.ts` adds `<resources>/licenses` (THIRD-PARTY-LICENSES.txt with the shipped npm
packages, SOURCE-OFFER.txt, NOTICE) and refuses copyleft npm packages; `bun run dist` in
`apps/desktop` runs it with the web and main builds, for one platform: this machine's, or the one
`--platform=<p>` or a Mac arch flag names.
The build, `verify.ts` and the installer's afterPack hook fail a bundle with an unlicensed file,
and the hook fails an app missing the web build, the tools or the notices
(`packaging/src/app-resources.ts`).

**Platform differences** (paths, PATH syntax, stop signals, process-tree kill, keeping the agent
token private) live in `packaging/src/os.ts`, re-exported by `@loadpath/tools`: callers take an
`Os` (`currentOs()`, or `osFor("win32", fakes)` in tests). oxlint bans `process.platform` and
platform imports elsewhere. On Windows a tool's process tree is killed with `taskkill /T /F`,
the host also stops on SIGBREAK (Windows never delivers SIGTERM), and the agent token gets an
ACL with one entry, the user, and no inherited ones (`icacls /inheritance:r /grant:r`); on
macOS and Linux it is mode 0600.

They are GPL: run them as separate processes only, never link them. A missing tool is a
`ToolMissing` error whose `fix` names the install command (`scripts/setup-tools.sh`).

## Units

Internal unit system is **mm, N, MPa, tonne/mm³, s** (consistent; CalculiX is unitless).
Strings like `"500 N"`, `"2 mm"`, `"50 psi"`, `"9.81 m/s^2"`, `"2.7 g/cm^3"`, `"69 GPa"`, `"5 kg"`
(as a mass under gravity → force, only where the command allows mass) are parsed by
`@loadpath/contracts` `units` into branded internal values. A bare number is rejected with a fix
("write 500 N"). Wrong dimension (`"5 mm"` for a force) is rejected naming the expected dimension.
A quantity may be arithmetic over such terms, `+ - * /` and brackets (`"1200 N / 4"`,
`"2 kN + 300 N"`, `"3 * 25.4 mm"`), parsed by a small recursive-descent grammar
(`quantity-expression.ts`, never `eval`): terms of one dimension add, only plain numbers multiply
or divide, and the command keeps the result in the first unit written (`"2.3 kN"`), so history and
files read the value. Dividing by zero, a bare number in a sum and a term of the wrong dimension are
refused in plain words (`"3 mm" in "2 kN + 3 mm" is a length, but a force is expected here.`).
Temperatures take no arithmetic. The app's fields, the CLI and MCP all go through this parser.

Every unit is one row of the units table (`unit-table.ts`), which the parser reads. Code that
shows a value in another unit asks the same table: `toUnit("pressure", material.E, "GPa")`,
`convert("mass", kg, "kg", "g")`, `unitRatio("length", "in", "mm")`, or the phrases built on them
(`forceText`, `lengthText`, `massText`). `test/no-unit-factors.test.ts` fails on a conversion
factor typed in place outside the units module (`E / 1000`, `* 25.4`, `const G_CM3 = 1e9`); a
power of ten that is not a conversion (a tolerance, a timer) needs an allow-list entry with its
reason only when its line also names a physical unit.

## Geometry and naming (M6)

`GeometryIndex` is produced by the mesher adapter on import. It is the only description of
geometry the rest of the system sees.

```ts
type FaceKind = "plane" | "cylinder" | "cone" | "sphere" | "torus" | "bspline" | "other"
interface FaceInfo {
  id: FaceId // stable within one import: "f12"
  kind: FaceKind
  area: number // mm²
  centroid: Vec3 // mm
  normal?: Vec3 // planes: outward unit normal
  axis?: { origin: Vec3; direction: Vec3 } // cylinder/cone
  radius?: number // cylinder/sphere
  concave?: boolean // cylinder: true for a hole (material outside)
  bbox: { min: Vec3; max: Vec3 }
  adjacent: FaceId[]
  fingerprint: string // kind + rounded area/centroid/normal/radius; used to re-match
}
interface EdgeInfo {
  id: EdgeId
  faces: FaceId[]
  length: number
  dihedralDeg: number
  sharpConcave: boolean
}
interface GeometryIndex {
  source: { kind: "step" | "solidcraft"; path: string; sha256: string; units: "mm" }
  bodies: { id: BodyId; volume: number; bbox: Box; faces: FaceId[] }[]
  faces: FaceInfo[]
  edges: EdgeInfo[]
  features: Feature[] // derived groups, see below
}
```

**Derived features** are computed once from the index (in `@loadpath/study`, not the adapter):
`hole` (one or more coaxial concave cylinder faces of equal radius), `boss` (convex cylinder),
`planar face groups` by normal (`+Z` faces, etc). Each gets an auto name: `hole1..n` ordered by
position (x, then y, then z), `face.top` / `face.bottom` / `face.+X` for the extreme planar
faces, otherwise `fN`. On top of these, `recognise.ts` finds bosses (convex cylinders around an
axis) and their bores, hole patterns (equal holes on a bolt circle or in a row) and pockets; each
pattern and pocket is a group targeted by handle (`bolts1`, `bolts1[0]`, `row1`, `pocket2`) and
listed by `geometry.query` with its words.

**Selectors** (the `target` of supports, loads, refinements, probes). One of:

1. Name string: `"hole3"`, `"face.top"`, or a user named set `"holes.mount"`; `"holes.mount[*]"`
   means every member; `"holes.mount[0]"` one member.
2. Explicit ids: `{ "faces": ["f12", "f13"] }` (what a click on an unnamed face produces).
3. Several names: `{ "names": ["hole1", "hole3"] }`, each parsed like a name selector (members
   allowed: `"holes.mount[0]"`). What the UI sends when the user picks several named features,
   so history sentences keep the names. Re-matching renames each entry to the feature now holding
   its faces.
4. Query: `{ "query": { "kind": "hole", "diameter": "8 mm ± 0.5 mm", "near": [0,0,0], "normal": "+Z", "largest": 2 } }`.
   `kind` also accepts unambiguous aliases (`QUERY_KIND_ALIASES`: plurals such as `"holes"`, and
   `"planar"`/`"flat"` for `"plane"`, `"cylindrical"`, …). Decoding replaces an alias with its
   kind, so nothing past the boundary, and no saved study, sees an alias. Ambiguous words
   (`"round"`) stay errors.
5. Selector string (alias of a query, after CadQuery's string selectors, Apache-2.0):
   `{ "query": ">Z[-2]" }`, `{ "query": "%CYLINDER and |Z" }`. `@loadpath/contracts`
   (`selector-grammar.ts`) parses it at the boundary into a typed `FaceExpression` AST and encodes
   it back to its canonical string (what a study file stores); `@loadpath/study`
   (`face-expression.ts`) resolves it against the face topology. As in CadQuery every term filters
   the whole part and `and` / `or` / `not` / parentheses combine the sets.

   | Term                | Faces                                                                          |
   | ------------------- | ------------------------------------------------------------------------------ |
   | `>Z`, `<Z`          | centre furthest along +Z / -Z, any surface type                                |
   | `>Z[n]`, `<Z[n]`    | n-th level of planar faces normal to Z, ascending for `>`, descending for `<`  |
   | `+Z`, `-Z`, `Z`     | planar faces whose outward normal points that way (within 5°)                  |
   | `\|Z`, `#Z`         | planar normal parallel / perpendicular to Z; for cylinders and cones, the axis |
   | `%PLANE` … `%OTHER` | surface type (`PLANE CYLINDER CONE SPHERE TORUS BSPLINE OTHER`)                |

   Levels group centres within the geometry's length tolerance (1e-4 × the part diagonal).
   Resolved faces become members as people name them: a hole or boss whose faces are all
   selected is one member under its name, every other face its own member, and history
   sentences add what the string matched in place words:
   `Named ">Z[-2]" (the top of the base) as "base.top"`. Refused at parse time with
   `SelectorInvalid`, naming the construct and the equivalent: `>>Z` / `<<Z`, vector and diagonal directions, named views (`top` is `>Y` in
   CadQuery), edge types (`%CIRCLE`), freeform types Loadpath does not distinguish
   (`%REVOLUTION`), `exc` / `except` (write `A and not B`), an index after anything but `>` / `<`,
   and `not A and B` without parentheses (CadQuery reads it as `not (A and B)`). A bare
   CadQuery string as a name selector fails with a fix that wraps it in `{"query": …}`.

6. Patch (support and load targets only, `TargetSelectorSchema`): part of one flat face,
   `{ "patch": { "on": "face.bottom", "center": [30, 20, 0], "radius": "5 mm" } }` or with
   `"size": ["20 mm", "10 mm"]` for a rectangle (exactly one of the two; its sides run along the
   face's frame: `u` is world X projected into the plane, or Y when the normal is near X). It
   resolves to its host face (members and `targetFaces` are the host), so checks and history
   treat it as that face; `study/src/patch.ts` decides the fit on the face's drawn triangles
   (`PatchOffFace`, with the largest radius that fits; `PatchNeedsFlatFace` when `on` is not one
   flat face), and `support.add`, `load.add` and `study.check` all ask it. On re-import the host
   re-matches and the centre moves with the face's centroid. The mesher cuts each patch into its
   face before meshing (`mesher-gmsh/python/imprint.py`, OpenCASCADE fragment, untouched faces
   keep their ids) and returns each patch's region; the request builder maps a patch item onto
   that region. Two patches apart on one face are not `LoadOnSupportedFace`.

A selector resolves to a non-empty `FaceId[]` or fails with an error listing the closest
matches. Named sets store their resolved faces **and** each face's fingerprint so that after a
geometry change (SolidCraft edit, re-import) they re-match: by SolidCraft feature name when
known, then by fingerprint similarity, and ask (status `needs-confirmation`) when the best match
is ambiguous (PRD risk table).

## Commands (M5, principle 4)

Every change is a JSON command. UI, CLI scripts, MCP and the desktop app send the same objects.
Schemas live in `@loadpath/contracts` and are the single source; the MCP tool input schemas, the
`format: "json"` replies of `results_summary`, `study_run`, `results_probe` and `study_snapshot`
(encoded by one contracts schema each; no tool declares an MCP `outputSchema`) and the command
reference doc are generated from them. A headless MCP session lists no view tools (`toolsFor` in `packages/mcp/src/server.ts`): no
app shows it. Each family has its own file under
`contracts/src/commands/` (geometry, material, support, load, mesh, study, results, view,
report); `commands.ts` only composes the unions.

```jsonc
{ "cmd": "geometry.import", "path": "bracket.step" }
{ "cmd": "study.new" }                                // clear the setup on the same part (see below)
{ "cmd": "selection.name", "name": "holes.mount", "target": { "query": { "kind": "hole", "largest": 2 } } }
{ "cmd": "selection.remove", "name": "holes.mount" }  // refused (SelectionInUse) while an item or set targets it
{ "cmd": "material.assign", "material": "al-6061-t6" }                       // or { "custom": { "E": "69 GPa", "nu": 0.33, "density": "2.7 g/cm^3", "yield": "276 MPa", "name": "…" } }
{ "cmd": "support.add", "kind": "fixed", "target": "holes.mount[*]", "name": "Bolt holes" }   // kind: fixed | sliding | pinned
{ "cmd": "load.add", "kind": "force", "target": "face.top", "value": "500 N", "direction": "-Z" }
{ "cmd": "load.add", "kind": "pressure", "target": "f7", "value": "2 MPa" }                   // normal to face, positive = into face
{ "cmd": "load.add", "kind": "gravity", "value": "9.81 m/s^2", "direction": "-Z" }
{ "cmd": "load.add", "kind": "bearing", "target": "hole1", "value": "1 kN", "direction": "+X" }
{ "cmd": "load.add", "kind": "remote", "target": "face.+X", "value": "200 N", "direction": "-Z", "point": [0, 0, 50] }
{ "cmd": "load.add", "kind": "force", "target": "face.top", "value": "500 N", "direction": { "normal": "face.top" } }   // into the part; "reverse": true turns it
{ "cmd": "load.add", "kind": "bearing", "target": "hole1", "value": "1 kN", "direction": { "along": { "names": ["face.top", "face.+X"] } } }  // along the edge two faces meet at; {"along": "hole2"} is a hole's axis
{ "cmd": "mesh.set", "size": "auto" }                 // auto | coarse | fine | "<n> mm"
{ "cmd": "mesh.refine", "target": "hole1", "size": "0.5 mm" }
{ "cmd": "study.set", "targetSafetyFactor": 2, "maxDisplacement": "0.5 mm", "name": "Bracket static" }
{ "cmd": "study.set", "maxDisplacement": null }       // null clears a criterion; an absent key keeps it
{ "cmd": "study.goal", "goal": { "minimise": "mass" } }  // rank each new version of the part; null clears it
{ "cmd": "study.check" }                              // problems, and the setup in words
{ "cmd": "study.check", "expect": { "loads": [{ "kind": "force", "value": "1 kN", "direction": "+Y", "on": "hole2" }],
  "held": [{ "on": "hole1" }, { "on": "hole3" }], "material": "al-6061-t6", "targetSafetyFactor": 2 } }  // also every mismatch with the request
{ "cmd": "item.update", "id": "load-2", "patch": { "value": "750 N" } }
{ "cmd": "item.remove", "id": "load-2" }
{ "cmd": "item.suppress", "id": "load-2", "suppressed": true }
```

`study.new` clears named sets, material, supports, loads, refinements, mesh settings, criteria
and the name in one undoable history entry. Geometry, history (the audit trail) and the item id
counters stay, so ids are never reused within a study. To change parts, follow it with
`geometry.import`.

`study.copy { path, name?, analysis? }` writes the open study's setup to a new study file (the
same geometry link, named sets, material and mesh settings) and opens it in place of the
original, like `study.open` (access `replace`: Busy during a job, a fresh undo history, no
results). With `analysis` the copy is of that type and keeps only what the type accepts, read
from `ANALYSIS_KIND` (an item kind the type marks `ignored`, a criterion it does not judge by;
`copyStudy` in `@loadpath/study`). The copy keeps the history, which says who set the material
and sets, plus one entry naming the file it came from. The value (`StudyCopied`) lists the items
kept by label and, one plain sentence each, what was dropped and why ("Force-1, Force 500 N on
face.top, −Z: a frequency study does not use loads."). The path follows the agent write rule
(`PathOutsideStudy`); the open study's own file is refused. MCP: `study_open { path, copy }`.

`study.sample { name }` opens a sample Loadpath ships, named from the closed set `SAMPLES` in
contracts (a part, plus a ready-to-run study for some). The server reads it from its samples
folder (`samplesDir`: the repo's `examples/` from source, `<resources>/samples` in the packaged
app, which the afterPack check requires), copies it into the study folder (reusing an identical
copy, never overwriting a different file: `l-bracket-2.step`), then imports the part or opens the
study. `DEFAULT_SAMPLE` is the one the app offers. MCP: `geometry_import { sample }`.

**Directions from the part.** A force, bearing or remote load's `direction` (`DirectionSchema`,
`contracts/src/direction.ts`) is an axis, a vector, or a reference: `{ "normal": <selector> }`
(flat faces sharing one normal; the load points into the part) or `{ "along": <selector> }` (a
hole's, boss's or cylinder's axis, or the straight edge where two faces meet), each with an
optional `reverse`. Gravity, queries and `expect` take only an axis or vector
(`FixedDirectionSchema`). The reference's faces are stored on the item (`reference`, a target)
and re-matched on re-import like `target` (a re-match report and `selection.confirm` name them
`{"item": "load-2", "of": "direction"}`); the vector is worked out from them whenever it is
used (`loadDirection`, `@loadpath/study` `direction.ts`), so a load normal to a face follows
the face when it tilts. Faces without such a direction are refused by `load.add` and
`item.update`, reported by `study.check` and refused by `study.run` with `DirectionNotPlanar` or
`DirectionNoAxis`. The snapshot's item carries the resolved unit vector as `direction`, and the
intent line says both: "normal to the top of the base, into the part, which is −Z (down)". The
planned per-direction fixtures (PARITY FX-5) take the same type.

`study.apply { commands, dryRun? }` applies setup commands (every mutating command but
`geometry.import`) as one change. The session folds them over the study in memory
(`applyCommands` in `@loadpath/study`) and commits once: each command keeps its own history
entry and sentence, and one `history.undo` takes them all back. If any fails, nothing changes
and the error is that command's own, its message prefixed `commands[i] (cmd): ` and
`details.step` and `details.cmd` set. `dryRun: true` answers the same value (`StudyApplied`:
what each command did, the items and named sets made, `study.check` after them) and commits
nothing. The MCP `study_apply` tool sends it; no client applies commands one by one and undoes
on failure.

Read/run commands (no state change, not in undo history): `geometry.query`, `study.check`,
`study.run`, `mesh.generate`, `results.summary`, `results.probe`, `results.list`, `results.render`, `study.sweep`,
`report.export`, `study.save`, `study.open`, `history.undo`, `history.redo`, `agents.pause`,
`standards.use`.

`mesh.generate` meshes the study as set up without solving, as a job of kind `"mesh"` (it needs
a part, not a material). Its value `MeshGenerated {outcome, mesh}` gives the element and node
counts, the size, the element quality (minimum SICN per element: `min`, `mean`, `poor` below
`POOR_ELEMENT_QUALITY` 0.2, `poorOnSetup` touching a fixture or load) and a sentence in words.
Asked again for the same setup (same `meshKey`: part, size, active refinements, patches) it
answers `"alreadyMeshed"` without meshing. The server keeps that mesh, keyed by everything the
mesher is given, and a run of the same setup starts from it instead of meshing again. The
snapshot's `mesh.generated` holds its skin and per-vertex quality blobs, and `stale` once the
setup meshes differently; `results.render "meshQuality"` draws it (and `"mesh"` before any run).
A `MeshingFailed` error from any mesh carries `details: MeshFailureDetails {faces, places,
likely, log?}`: the faces the mesher named (Gmsh's failing surface tags), or, when Gmsh gave only
a point, the import report's mesh-breaking faces with `likely: true`. Its message says them in
place words with the import report's nouns, never ids; the app highlights them and offers a mesh
control there.

`history.undo` / `history.redo` take `steps?: n` or `to?: "h-4"` (through that entry,
inclusive; not both) and move as one step: one `study.changed` event, all or nothing (asking
for more than can move is `NothingToUndo`/`NothingToRedo` and changes nothing). The value lists
every entry moved (`entries`, in the order reverted or replayed). Changes made before the study
was opened cannot be undone.

What the next undo and redo would move is in the snapshot (`undoNext`, `redoNext`: that step's
history entries, oldest first, several for a `study.apply`; null exactly when `canUndo` or
`canRedo` is false) and in the `HistoryMove` value. `historyLabel` in contracts words them,
naming another author's change: "Undo added force 500 N on the top of the base, −Z (Claude)". The
app's Undo and Redo menu items, palette rows and tooltips and the MCP `history_undo` reply print
the same label. A move emits `study.changed {reason, by, entries}`, so every client can say who
moved which changes ("You undid added force 500 N … (Claude)") and select what changed.

`agents.pause { paused }` is a session control command (not in history, answers during a job):
only a person may send it. While paused, every command from an author who is not a person (an agent
or a script) fails with `AgentsPaused`, whose fix says to stop and ask the user; people keep
working. Pausing emits `agents.paused { paused, by }`; the value and `snapshot.agents` are
`{ paused, connected: [{ name, since }] }`.

`standards.use { path }` chooses the company standards file (null: find one next to the study
again). Like `agents.pause` only a person may send it, so an agent cannot choose the rules it is
judged by;
its value is the snapshot's `standards`. A workspace sends it to every tab and repeats it on new
ones. Company standards are described below the study file.

Every applied mutating command is stored in history with
`{ id, cmd, author: { kind: "human" | "agent" | "script", name: string }, at: ISO8601, sentence }`
(who each kind is: [Who is acting](#who-is-acting)). Items
created by a command carry the same `author` (`createdBy`), and so do the material and each named
set, so reports and the study tree can show who set up what (M17, guardrail). In study files
the material's and sets' authors are not stored separately: they come from the history.

`sentence` is written when the change is applied (`describeChange` in `@loadpath/study`), so it
can name what was replaced: "Updated the force on the top of the base: 500 N → 750 N" (old → new
for every patched field), "Cleared max displacement (was 0.5 mm)", "Added fixed support on the 8
bolt holes around the large bore". People read these in Undo, Redo and the activity feed, so
they never contain an id a command uses: no named set ("holes.root"), geometry handle ("hole1",
"face.top"), face id, item id ("load-1") or numbered label ("Fixed-2"). An item is called by the
name someone gave it, else by what and where it is ("the force on the top of the base"); a
target is said by the place it covers on the part (`@loadpath/study` place words). Every word in
a change fact is `PlainText` (`@loadpath/text`), which only `describe.ts` in `@loadpath/study`
may make (`test/plain-text-makers.test.ts`), and `plain-history.test.ts` checks every command against
`rawIdsIn`. Entries in older files get a sentence from the command alone on load.

Result of executing any command: `{ ok: true, value, events } | { ok: false, error: LoadpathError }`,
where `LoadpathError = { code: LoadpathErrorCode, message, fix, details? }`.

Every command's `value` has a published schema, `COMMAND_VALUE_SCHEMAS[cmd]` in
`@loadpath/contracts` (`values.ts`): `Applied` for mutating commands (`Imported` for
`geometry.import`), `GeometryQueryResult`, `StudyChecked`, `ResultSummary` (`study.run`,
`results.summary`), `ProbeResult`, `RenderResult`, `SweepResult`, `ReportResult`, `Saved`,
`Opened`, `StudyCopied`, `HistoryMove`. The session's dispatch is typed against them (`CommandValue<K>`), so the
server cannot answer with a shape the schema does not describe. Clients run commands through one
`CommandClient` (`client.ts` in contracts): `commandClient(send, author).run<K>(command:
CommandInput<K>): Promise<Result<CommandOutput<K>, LoadpathError>>` decodes the value once, at the
transport (`send`: the WebSocket, or `sessionSend(session)` in process), so its type follows the
command name (unknown fields ignored; a mismatch is `UnexpectedResult`). MCP tools, the CLI and the
web client (`commandsOf` in `apps/web/src/client`) use it; outside input (agent arguments, script
lines, argv) is checked first with `parseCommand` / `commandInput`, which give the session's own
errors. No client keeps a private copy of a result shape or decodes one itself.

`geometry.query` takes a `target` selector or, as shorthand, a top-level `query`:
`{ "cmd": "geometry.query", "query": { "kind": "hole" } }` means `target: { query: { kind: "hole" } }`.
Giving both is an `InvalidCommand`. Every command's catalog entry (`COMMAND_CATALOG`) carries
examples of its common uses (name, query and near-point lookups for selectors); a test checks
that they all decode.

### Error codes

Each code is one `Schema.TaggedError` class in `@loadpath/contracts` (`errors.ts`), carrying
`message`, `fix` and optional `details`; `LoadpathError` is their union and `LoadpathErrorCode`
(`LOADPATH_ERROR_CODES`) the closed set of tags, so a misspelt code does not compile, clients can
switch on `_tag` exhaustively, and Effect code recovers with `catchTag`. Adapter codes
(`MesherError`, `SolverError`) pass through unchanged and must be members, and so do the codes
the MCP layer raises itself: `@loadpath/mcp` has no error union of its own. A contracts test
checks that this table and the union list the same codes.

| Group       | Codes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Input       | `InvalidCommand`, `UnknownCommand`, `InvalidAuthor`, `QuantityInvalid`, `QuantityOutOfRange`, `UnitMissing`, `UnitUnknown`, `UnitWrongDimension`, `SelectorInvalid`, `SelectorUnresolved`, `DirectionInvalid`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Study state | `NoGeometry`, `ItemNotFound`, `MarkupNotFound`, `SelectionNotFound`, `SelectionInUse`, `TargetNotCylindrical`, `BearingAlongAxis`, `BearingFacesMissLoad`, `DirectionNotPlanar`, `DirectionNoAxis`, `NothingToUndo`, `NothingToRedo`, `StudyFileInvalid`, `NoStudyPath`, `RecoveryRefused`, `FileNotFound`, `Busy`, `CheckFailed`, `SweepTooLarge`, `MeshStudyUnavailable`, `SolidCraftUnavailable`, `MeshFaceMissing`, `SlidingNeedsPlane`, `PatchOffFace`, `PatchNeedsFlatFace`, `AgentsPaused`, `NothingToCancel`, `ProposalStale`, `RunCancelled`, `PathOutsideStudy`, `SessionEnded`, `NoTabs`, `TabNotFound`, `TabUnsaved`, `NothingToReopen`, `NoUpdate`, `KindNotAvailable`, `NoAxis`, `RemoteNoRotation`, `ComponentsNothingHeld`, `SymmetryNotPlanar`, `SymmetryMissesPart`, `SymmetryNotOnBoundary`, `ElasticNoNormal`, `ShellThicknessMissing`, `ShellNotThin`, `BeamSectionInvalid`, `BeamNoOrientation`, `BodiesOverlap`, `NoInterface`, `TieIncomplete`, `HolesNotCoaxial`, `ConnectorOnSupportedFace`, `StandardsFileInvalid` |
| Results     | `NoResults`, `ResultsStale`, `NoSafetyFactor`, `AnalysisNotAvailable`, `RenderFailed`, `ReportFailed`, `UnsupportedFormat`, `WriteFailed`, `PathNotChain`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Mesher      | `ToolMissing`, `GeometryImportFailed`, `NoSolid`, `TessellationFailed`, `MeshingFailed`, `UnknownFace`, `BadRequest`, `HelperCrashed`, `ImportTimeout`, `MeshTimeout`, `MeshTooLarge`, `OutOfMemory`, `HealFailed`, `ProtocolError`, `MesherOutputInvalid`, `MidSurfaceFailed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Solver      | `RigidBodyMotion`, `SolverFailed`, `SolverTimeout`, `ResultsUnreadable`, `ContactNotConverged`, `ContactSlips`, `LoadNotReached`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| MCP         | `InvalidArguments`, `NotASetupCommand`, `UnknownTool`, `UnexpectedResult`, `AppNotRunning`, `AppDisconnected`, `AgentTokenMissing`, `AppVersionMismatch`, `BridgeError`, `InternalError`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| CLI         | `Usage`, `ScriptInvalid`, `PortInUse`, `ClientConfigUnreadable`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

**Missing steps.** The earlier steps a command can be refused for (a part, a material, a
support, a load, results, fresh results, an earlier run) are declared once, in
`@loadpath/contracts` `prerequisites.ts`: `COMMAND_PREREQUISITES` lists each command's, and must
name every command. A refusal for one starts with what is missing and its fix names the command
that supplies it (`prerequisiteError`: "No part yet, so there is nothing to mesh." /
`Import one with {"cmd":"geometry.import",...}`), and so do the run's `NoGeometry`, `NoMaterial`,
`NoSupports` and `NoLoads` problems. The app greys out a button whose command (`sends`) lacks a
step, with `prerequisiteReason` as its tooltip ("No load yet. Add one first.").
`apps/server/test/prerequisites.test.ts` runs every catalog example at each stage of a setup and
fails when a refusal does not say the step and its command, or a command is refused for a step it
does not list; `apps/web/test/commands.test.ts` holds the buttons to the same words.

Every error that leaves Loadpath also carries `retry`, the code's disposition from the
exhaustive `ERROR_RETRY` map (a new code without one does not compile): `"safe"` means send the
same request again (`Busy`, `WriteFailed`, `RenderFailed`, `AppDisconnected`, `BridgeError`),
`"after-fix"` means only after acting on `fix` (bad input, `BadRequest`, `MeshingFailed`,
`RigidBodyMotion`, ...), `"never"` means retrying cannot help: ask the user (`AgentsPaused`,
`InvalidCommand`, `UnknownCommand`, `ToolMissing`, `InternalError`, ...). Inside the server an
error is a `LoadpathError` class instance; the wire type `LoadpathErrorReply` is that class's
schema encoding (`LoadpathErrorReplySchema`: `_tag` goes out as `code`, `retry` is added), and
`CommandResult`, `run.failed` and failed sweep rows require it, so an error that skipped
`errorReply` does not compile. WebSocket replies carry it as
`error.retry`, MCP error text ends with a `Retry:` line, and CLI `--json` errors carry
`error.retry` (usage errors are code `Usage`, `"after-fix"`).

**Hostile input.** Every entry point is swept with hostile payloads from
`@loadpath/contracts/testing` (`hostileCases`): each catalog command's examples with each field
replaced by each of about 70 values (nulls and wrong types, NaN, Infinity, 1e308, −0, 100,000-character
strings, control and right-to-left characters, lone surrogates, objects nested 10,000 deep,
"constructor" and "\_\_proto\_\_", paths that climb out of the study folder, a link out of it, a
folder for a file, ids and selectors that point at nothing, empty lists). The commands come from
the catalog and the tools from `TOOLS`, so a new one is swept with no change to the tests: the
decoders (`decodeCommand`, `parseCommand`), the session through a workspace as an agent, every MCP
tool as listed when bridged, and `loadpath run --json`. Each answer is ok or a typed error whose
message and fix are plain words (no stack, no `undefined`, at most 2,000 characters: input is
repeated through `quoteInput`, JSON clipped to 60 characters); none throws or hangs; and a
refusal leaves the snapshot, history, undo and the study folder as they were. Input nested more
than 64 levels deep or holding a text over 4,096 characters is refused before it is decoded
(`inputShapeError`, in `decodeOrError` and `decodeCommand`, and on MCP tool arguments as
`InvalidArguments`), and a path a command writes must name a file, not a folder
(`writtenFilePath`).

`results.export { format: "viewer" | "vtu" | "gif", path?, field? }` writes the last run's
results for people without Loadpath, through `Solved.export` (the server's
`apps/server/src/export/`): `viewer` is one self-contained HTML page (the skin mesh quantised
and gzipped into a JSON block, a small inline WebGL 2 script, legend ticks, notes, callouts and
colours computed by the same `plotModel` as `results.render`; no network), `vtu` is a VTK XML
UnstructuredGrid (little-endian, UInt64 headers, raw appended data, cell type 24 in CalculiX's
C3D10 node order, every nodal field at full precision), and `gif` is a looping GIF89a of 24
frames drawn by the headless renderer with the deformation cycled and one camera
(`fitDisplacement`), `field` picking its plot. Without a path the file is
`<part>-results.<ext>` in the study folder; an extension naming another format is
`InvalidCommand`. The reply (`ResultsExported`) gives the path, bytes, frames and a note; what
opens each file is `RESULT_EXPORT_FILE[format].opens`. MCP sends it through `report_export`, the
CLI through `loadpath export`.

`report.export { format?: "html" | "pdf" | "docx", path?, show? }` writes one report model
(`reportModel` in `@loadpath/report`) in any format: HTML directly, PDF by printing that HTML with
headless Chromium (Electron's `printToPDF` in the desktop app, playwright-core with an installed
Chrome or Edge, or `LOADPATH_CHROMIUM`, elsewhere; the host passes a `PrintPdf` to
`createSession`), and Word (`docx`) from the model's rows. The format is `format`, else the
path's extension, else HTML; an extension naming another format is `InvalidCommand`. Without a
path the file is `<part>-report.<ext>` in the study folder. Printed formats lay out on A4 or
Letter by the host's locale (`paperFor`) and draw pictures at print resolution, on the light
background. The HTML carries the page itself (`@page` size and margins, a running header from page
2, "Page n of m" in the footer), so both printers use `PRINT_OPTIONS` and the CSS page size; Word
builds the same header and footer from the model. `show: true`
emits `report.show`, on which a connected app opens its report view; the value's `app` says
`"shown"` or `"no-app"`. It fails with `RenderFailed` (an image could not be drawn),
`ReportFailed` (the builder threw), `ToolMissing` (a PDF, and no Chromium could be started) or
`WriteFailed` (the file could not be written).

## Study file (M15)

`<name>.loadpath.json`: pretty-printed JSON, 2-space indent, keys in a fixed order, arrays in
creation order, no timestamps except in `history`, so diffs are readable. Holds: format version,
geometry source (path relative to the study file + sha256), named selections (with fingerprints), material,
supports, loads, mesh settings, study settings, items' `createdBy`, and the command history.
`study.open` replays nothing; it loads the state and re-resolves selections against the current
geometry (reporting any re-match). The geometry path is written relative to the study file and
resolved against the study file's folder on open, so a study folder can be moved or shared; an
absolute path in a hand-written file is accepted as is.

### Kept results

The last good run is kept beside the study, never in it (`session-core/src/kept-results.ts`):
`bracket.loadpath.json` keeps it in `bracket.loadpath.results/`, written after each finished run
(when the study has a file and the run's author may write there, as for `study.save`) and on every
save, so an untitled study's run lands with its first save. The folder holds `fields.bin`, the
solver's arrays raw and little-endian, 8-byte aligned, and `results.json`: the summary encoded with
`ResultSummarySchema`, the study exactly as it was solved, the solver's own document (`Solved.keep`;
the server's is `apps/server/src/kept-run.ts`), where each array lies and a checksum over all of it.
The fields go first and the document last, each through a temporary file and a rename. What is kept
is the server's `SolvedModel` (mesh, displacement, von Mises, principal stresses) and the fields
worked out from it, as float64, so every read after a reopen answers exactly as before; the skin and
extremes are worked out again by `solutionOf`, the function the run used. The robot arm sample
(101,419 nodes) keeps 14.3 MB of fields and a 0.56 MB document, and opens with them in about
0.6 s against a 36 s solve.

`study.open` (and a reopened tab, a restored recovery copy, a sample opened again) decodes the
folder at the boundary and publishes the run again (`Solver.restore`). It is current when the study
it solved has the setup of the study opened now (`setupKey`, both read from files and attached to
the same part); otherwise it comes back out of date (`STALE_CHANGED`), as after an edit, never as
current. A damaged or partial folder, a run made on another version of the part, or a part that did
not load opens the study without results and a plain note: in the `Opened` reply's `note`, in
`NoResults`'s message, and as the snapshot's `resultsNote`, which the app's right dock shows with a
Run button. The run before the last (`results.compare`) is not kept with its fields; its verdict
is, in the run log of `follow.json` (below).

### Company standards

A `loadpath.standards.json` (or `.jsonc`) holds a team's engineering rules: a minimum safety
factor by default and per type (`static`, `thermalStress`, `buckling` as its load factor,
`fatigue` as its fatigue safety factor, which `default` does not cover), company materials with
their source and optional fatigue data, built-in materials it forbids, required checks (a mesh-convergence
study, a least trust), a largest element size, report units and report metadata (company,
document-number prefix, a "Checked by" line). `StandardsFileSchema` in
`contracts/src/standards.ts` decodes it once, refusing unknown fields; `parseStandards` turns any
fault into one `StandardsFileInvalid` naming the file, the field and the fix. The person writes
it; docs/STANDARDS.md says how.

The session (`session-core/src/standards.ts`) uses the file the person chose in Settings
(`SessionConfig.standardsFile`, the desktop's `standardsFile` preference, `standards.use`), else
the first found walking up from the study's folder (its file's, else `workDir`). It looks again
after every command that changes, moves, runs or writes the study, after `study.check`, and every
`follow.checkMs` (2 s), so a file the person fixes applies with no command; never before a
command, so nothing overtakes it; and a run looks again as it starts. A change emits
`standards.changed`. The snapshot's `standards {inForce, changed}` carries what is in force
(`none`, `applied {path, chosen, stamp, rules}`, or `error {path, chosen, message, field, plain,
fix}`, where built-in defaults apply) and what changed since the study file was saved. Agents
read the rules there; `study_snapshot` text names them. In an error, `message` and `field` are
for agents (the file's path, the dotted field); `plain` and `fix` are for the person: the field in
words from `STANDARDS_FIELD_LABELS` (`contracts/src/standards-fault.ts`, typed so every schema
field has words) and the file by its name only.

The solver is wrapped (`judgedSolver`): a study without a target is solved with the company
minimum (`withStandardTargets`; the study itself keeps none), and every summary is judged
(`judgeSummary` in `study/src/standards.ts`). The summary's `standards` records the stamp, the
deviations and the solver's own verdict (`before`), so judging again is exact. A lower target than
the company minimum is a deviation; it caps the verdict only when the result itself is below the
minimum. A forbidden material, a coarser mesh or too little trust caps it too: `holds` becomes
`belowStandard` ("Holds, below company standard", pass false). A required mesh-convergence study
that was not done adds the `standard` check (warn), which caps the trust badge and names the fix.
Units the report cannot write are a deviation that does not cap. Before a run, `study.check` and
the snapshot add `BelowCompanyMinimum`, `MaterialNotAllowed`, `MeshCoarserThanStandard` or
`StandardsFileInvalid`. Results judged under other standards than those in force come back stale
(`STALE_STANDARDS`), and `study.run` solves again instead of answering `alreadyFresh`.

The study file records the standards it was saved under as an optional `standards {name, version,
fingerprint}` (sha256 of the file's bytes), written only when standards apply and left out of
`setupKey`. It was added to format version 4 without a bump: older files open unchanged, but
Loadpath 0.1.8 and older refuse a file that carries the key. On reopen, `standards.changed` says
what changed, as a changed part is said. The report states the standards (name, version,
fingerprint and every deviation, or "No deviations") in all three formats, with the company, the
document number (`prefix + date + study-file sha256`) and the signature line in the document
block.

Format version 3 stores the study type and its criteria as `analysis`:
`{ "type": "static", "criteria": { "targetSafetyFactor": 2, "maxDisplacement": "0.5 mm" } }`.
Version 2 files (top-level `criteria`) open as static studies with those criteria, and version 1
files migrate through version 2 (`file-v1.ts`, `file-v2.ts`); both save as version 3.

A design goal is an optional `goal` inside `analysis` (`{ "minimise": "mass" }`), written only
when set, so it needs no new format version; its candidates are kept results, beside the study
(the design loop, below).

### Analysis types

A study is one of `static`, `modal`, `buckling`, `thermal`, `thermalStress`, `transientThermal`,
`fatigue` (`contracts/src/analysis.ts`). Settings and criteria are a union per type, so a frequency study
cannot hold a safety-factor target; `study.set` keeps flat criterion keys and refuses one the
study's type does not judge by (`InvalidCommand`). Each layer says what a type does in one table
keyed by the type, and dispatches through `matchAnalysis` / `matchSummary`:

| Layer          | Table                                                         |
| -------------- | ------------------------------------------------------------- |
| Study          | `study/src/analysis-kinds.ts` (`ANALYSIS_KIND`)               |
| Solver adapter | `solver-calculix/src/steps.ts` (`STEPS`, by step kind)        |
| Server         | `server/src/pipeline/kinds.ts` (`PIPELINES`)                  |
| Results        | `contracts/src/results.ts` (`SUMMARY_SCHEMAS`)                |
| Text (MCP/CLI) | `text/src/analysis-text.ts` (`SUMMARY_TEXT`, `CRITERIA_TEXT`) |
| Report         | `report/src/analysis-sections.ts` (`REPORT_SECTIONS`)         |
| App            | `web/src/lib/analysis-kinds.ts` (`VERDICT_NUMBERS`, targets)  |

`test/no-kind-switch.test.ts` fails on a comparison or `case` on a type anywhere else. A type whose
`ANALYSIS_KIND` entry is not `available` is listed by `study.check` as `AnalysisNotAvailable`, and
`study.run` fails with it.

### Fatigue

A fatigue study (`fatigue`, docs/specs/study-types/09-fatigue.md, RESULTS-METHOD "Fatigue life")
carries the static setup and post-processes the static pipeline's trusted stress
(`server/src/pipeline/fatigue.ts` runs `runStatic`, then reads the stress). Its settings are the
cycle (reversed, from zero, a ratio), the surface, survival, mean-stress line, stress measure,
loading and an optional diameter for Marin's factors, and an optional spectrum (`blocks`: each a
scale of the loads, a cycle and a count); its criteria are `minLife` and `targetSafetyFactor` (the
fatigue safety factor). Keys added after the type's first files decode with their defaults, so
older study files read unchanged. The computation is pure and lives in `study/src/fatigue/`:
`curve.ts` is the one place that looks at a curve's kind and holds the data limits (a reading is
a life, "beyond" a cap, "endless" under an endurance limit, or "short" below the data);
`assess.ts` and `evaluate.ts` turn a field into the governing spot, Miner's damage and the
fatigue safety factor; `marin.ts`, `measure.ts`, `notes.ts` and `material.ts` (what the material
must carry, and the pre-solve problems `NoFatigueData`, `NoFatigueCycles`,
`FatigueMaterialsDiffer`). Materials carry curves as `FatigueData` (`contracts/src/
material-fatigue.ts`): the library's handbook fits, or a custom or company material's
`fatigue` input (`material-fatigue-input.ts`). The summary is `FatigueSummary`, with the static
numbers inside (`staticResultsOf`); the run keeps a per-node `damage` field beside the static ones,
drawn as the `damage` plot.

**Heat studies.** `thermal.add` items (`thermal-1`, …; kinds temperature, convection, heatFlux,
heatPower, radiation, the last three with optional time profiles) hold how heat enters and leaves;
each type's `ANALYSIS_KIND.items.thermal` says whether it uses them. What each type reads from the
material (conductivity, specific heat, expansion), whether it needs a heat path and where its
temperatures come from are one table, `THERMAL_RULES` (`study/src/thermal-checks.ts`), which
raises `NoThermal`, `NoHeatPath`, `ThermalConflict` and `NoConductivity`/`NoSpecificHeat`/
`NoExpansion` before the run. The adapter's `heat` step (`solver-calculix/src/heat.ts`) solves
steady or transient heat on the static mesh and returns, per written increment, the temperatures,
the heat flux and the heat through every boundary worked out from the field
(`heat-flows.ts`); a transient also returns the energy stored and through each boundary. The
server's pipelines (`pipeline/thermal.ts`, `transient-thermal.ts`, `thermal-stress.ts`, sharing
`heat-core.ts`) judge the heat balance like equilibrium and publish temperature and heat flux on
the skin (`ResultsSnapshot.heat`); thermal stress passes the static pipeline a
`TemperatureSource`, so every stress mesh, the singularity check's refined one included, is
loaded by a heat solve on that mesh. A static step takes temperatures through
`SolveRequest.temperature` (uniform or per node), from a uniform `load.add {kind:
"temperature"}` or from a heat solve.

## Pre-solve checks (M3)

`study.check { expect? }` returns `StudyChecked = { problems: Problem[], intent: IntentLine[] }`.
`Problem = { code, severity: "error" | "warning", message, fix, items?: ItemId[], faces?: FaceId[], command? }`.
At least: `NoGeometry`, `NoMaterial`, `NoSupports`, `NoLoads`, `UnderConstrained` (rigid body
modes not removed: e.g. only sliding supports, or only one pinned axis; detect from support
kinematics), `FreeBody` (a body with no support path), `SelectorUnresolved`,
`SuspiciousMagnitude` (e.g. pressure > 1000 MPa, force implying stress > 100× yield, or E / 100
without a yield, on the loaded area, or gravity under 0.01 g: probably a unit mistake),
`SuspiciousMaterial` and `SuspiciousPartSize` (spec 51: a custom material's values against its
library row or family and against what any solid has; a part outside 1 mm to 20 m across, with the
file's declared length unit). Every one of these names the unit slip that explains the value, from
one table (`SLIPS` in `contracts/src/material-ranges.ts`), and carries a `command` only when exactly
one slip fits. A custom material no solid can have (density over 23 g/cm³, E over 1200 GPa, √(E/ρ)
over 18 km/s) is refused by `material.assign` itself; one saved before that is an error problem.
`LoadOnSupportedFace`, `LoadIntoSupport` (a force whose
line of action runs straight into a held hole across its axis, or that presses on the edge of a
plate fixed by its flat side while a larger face points the same way, as a hook loaded on its back
plate's top rather than its arm: a warning; `largerFaceSameWay` in contracts is the one rule for
"a larger face points the same way"; a run made with it says so again in its verdict's notes, which
the card shows beside the verdict), and `SlidingNeedsPlane` /
`TargetNotCylindrical` (a sliding support needs flat faces; a pinned support or bearing load needs
cylindrical ones; `supportGeometry` in study decides, and `support.add` fails with the same codes),
and `BearingAlongAxis` / `BearingFacesMissLoad` (a bearing load pushes across its hole, within 45° of
the side its faces cover; `bearingGeometry` decides with `bearingPressure` from contracts, the same
function the solver builds the pressure with, and `load.add` fails with the same codes). `study.run`
refuses to solve while any `error` problem exists (principle 1), and every refusal it can reach
before solving is one of these problems first: `apps/server/test/run-check-agree.test.ts` holds a
case per refusal.

### The setup against the request (WA-intent)

A study can mesh, solve and pass every check while modelling the wrong thing (Ma et al.,
arXiv:2605.09360). Two parts of `study.check` (`checkAgainst` in `@loadpath/study`) close that
gap:

- **`intent`**: the setup restated in plain words, in order material, supports, loads, criteria
  ("Held fixed at the left hole in the base and the right hole in the base.", "Loaded by a 1,000 N
  force along +Y on the hole in the wall."). Places come from the place namer, never face ids;
  MCP and CLI text append feature handles ("(hole1)"). Each line carries `item` (supports and
  loads) and `setBy: { entry, cmd, author } | null`, the history entry that last set it (an
  item's latest `item.update`/`item.suppress`, else the add that made it).
- **`expect`** (`Expectations` in `contracts/src/intent.ts`): the request's facts as typed values,
  decoded by the setup commands' own schemas: `loads` (`kind` force, pressure or gravity; `value`
  with its unit; `direction`; `on`, a selector), `held` (`on`, optional `kind`), `material` (a
  library id), `targetSafetyFactor`, `maxDisplacement`. A bad unit or direction is the same
  `InvalidCommand` a setup command gives; a region that does not resolve is `SelectorUnresolved`
  naming `expect.held[i].on`. Comparisons are of parsed values: 1 kN is 1000 N (a mass is its
  weight), [0, 2, 0] is "+Y", 50 psi is 0.345 MPa, within 1% and 2°. Regions are compared by the
  faces they resolve to, so a query for the base holes, a named set and each hole by name agree
  when they are the same faces. A force split over several loads on the expected faces is
  summed. `loads` and `held` are the whole list: what the request does not name is reported too.
  Every mismatch is an `error` naming expected and actual and, where one command fixes it,
  carrying it as `command`, with one exception: an extra sliding support is a `warning` ("Not in
  the request: a sliding support on …"), since it often models a symmetry plane or contact the
  request does not spell out; it is seen but does not block the run. Without `expect` only `intent` is added.

| Problem code               | Raised when                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `AnalysisNotAvailable`     | The study's type has no solver in this build.                                             |
| `NoGeometry`               | No part is loaded.                                                                        |
| `NoMaterial`               | No material is assigned.                                                                  |
| `NoSupports`               | Nothing holds the part.                                                                   |
| `NoLoads`                  | Nothing loads it.                                                                         |
| `UnderConstrained`         | The supports leave a rigid-body motion free.                                              |
| `FreeBody`                 | A body touches no support.                                                                |
| `SelectorUnresolved`       | A target lost its faces or was re-matched uncertainly.                                    |
| `SuspiciousMagnitude`      | A load is so large or small it is probably a unit slip (names the slip).                  |
| `SuspiciousMaterial`       | A custom material value its kind of material does not have (an error if no solid can).    |
| `SuspiciousPartSize`       | The part is under 1 mm or over 20 m across: the file's length unit is probably wrong.     |
| `LoadOnSupportedFace`      | A load acts on faces a support holds.                                                     |
| `LoadIntoSupport`          | A load goes straight into a held hole or a plate's fixed side (a warning).                |
| `SlidingNeedsPlane`        | A sliding support is on curved faces.                                                     |
| `TargetNotCylindrical`     | A pinned support or bearing load is not on a hole.                                        |
| `BearingAlongAxis`         | A bearing load has a part along its hole's axis.                                          |
| `BearingFacesMissLoad`     | A bearing load points away from the part of the bore its faces cover.                     |
| `PatchOffFace`             | A patch runs over its face's edge or a hole, or its centre is off the face.               |
| `PatchNeedsFlatFace`       | A patch is on something other than one flat face.                                         |
| `DirectionNotPlanar`       | A load's direction is normal to faces that are not flat or face several ways.             |
| `DirectionNoAxis`          | A load's direction is along faces with no one axis and no straight edge.                  |
| `MeshTooLarge`             | The mesh would not fit in memory (estimated before meshing).                              |
| `LoadMissing`              | `expect`: a load the request names has nothing like it in the setup.                      |
| `LoadUnexpected`           | `expect`: a load the request does not name.                                               |
| `LoadKindMismatch`         | `expect`: the request's force is a pressure in the setup, or the reverse.                 |
| `LoadValueMismatch`        | `expect`: the magnitude differs (N for kN says the factor: "1,000× too small").           |
| `LoadDirectionMismatch`    | `expect`: the direction differs; "the sign is flipped" when it is opposite.               |
| `LoadPlaceMismatch`        | `expect`: the load is on other faces than the request's (the wrong hole).                 |
| `SupportMissing`           | `expect`: a region the request holds is not held.                                         |
| `SupportUnexpected`        | `expect`: a support holds faces the request does not (a warning when sliding).            |
| `SupportKindMismatch`      | `expect`: held, but not the way the request says (pinned for fixed).                      |
| `MaterialMismatch`         | `expect`: another material, or none.                                                      |
| `CriterionMismatch`        | `expect`: the safety-factor target or displacement limit differs or is not set.           |
| `KindNotAvailable`         | An item of a kind this build cannot solve yet (written by a newer build).                 |
| `NoAxis`                   | A torque or spin has no axis given and its faces have none.                               |
| `RemoteNoRotation`         | A remote point must turn through faces whose nodes lie on one line.                       |
| `ComponentsNothingHeld`    | A fixture in chosen directions leaves every direction free.                               |
| `SymmetryNotPlanar`        | A symmetry fixture is on faces that are not one flat plane.                               |
| `SymmetryMissesPart`       | A symmetry plane does not cut the part.                                                   |
| `SymmetryNotOnBoundary`    | A symmetry fixture is not where the part was cut.                                         |
| `ElasticNoNormal`          | An elastic support has no face area to spread over.                                       |
| `MassWithoutBodyLoad`      | A point mass with no gravity or spin: it adds nothing to a static study.                  |
| `SymmetryAvailable`        | The part and its loads are symmetric: half the model would do (a suggestion).             |
| `SpeedOverspeed`           | A spin speed that is implausibly high for the part.                                       |
| `ShellThicknessMissing`    | Shell faces have no thickness.                                                            |
| `ShellNotThin`             | A shell's thickness is large against its span, so a shell is a poor model.                |
| `BeamSectionInvalid`       | A beam section's dimensions are impossible.                                               |
| `BeamNoOrientation`        | A beam's up direction lies along its member.                                              |
| `TrussMechanism`           | Truss members alone cannot hold the joints: the frame is a mechanism.                     |
| `ConnectionProposed`       | Bodies touch and a connection was proposed but not confirmed.                             |
| `ConnectionUnconfirmed`    | Bodies meet where no connection is safe to assume; one must be chosen.                    |
| `ConnectionsUnchecked`     | Import ran out of time before checking whether some pairs of bodies meet.                 |
| `BodiesOverlap`            | Two bodies share volume and no fit or bond explains it.                                   |
| `NoInterface`              | A connection's sides neither touch nor come within reach.                                 |
| `TieGapTooLarge`           | A bonded pair is farther apart than Loadpath would propose; the bond adds stiffness.      |
| `ContactUnheldBody`        | A body held only by contact may slide or turn away.                                       |
| `FrictionNotGiven`         | A contact pair has no friction coefficient: it is solved frictionless, never a guess.     |
| `PreloadNotGiven`          | A bolt clamps faces in contact without a preload: it carries nothing until they part.     |
| `PlasticCurveMissing`      | Plasticity asked for, but a material has no true stress-strain curve with a source.       |
| `ConnectorOnSupportedFace` | A connector's faces are already held by a support or tie.                                 |
| `HolesNotCoaxial`          | A bolt or pin goes through holes that do not share an axis.                               |
| `ConnectorMisfit`          | A connector its faces cannot carry now: a bolt larger than its hole, a head off its face. |
| `NoBodyMaterial`           | A body has no material.                                                                   |
| `LoadOnInterface`          | A load is on a face two bodies share, inside the part.                                    |
| `NoHeatPath`               | No boundary lets heat leave or sets a temperature.                                        |
| `NoThermal`                | A study type that needs temperatures has no thermal loads (nor a temperature load).       |
| `ThermalConflict`          | Two thermal boundaries set the same faces in conflicting ways.                            |
| `NoConductivity`           | The material has no thermal conductivity.                                                 |
| `NoExpansion`              | The material has no thermal expansion coefficient.                                        |
| `NoSpecificHeat`           | The material has no specific heat.                                                        |
| `NoFatigueData`            | The material has no fatigue (S-N) data, or no ultimate strength to use it with.           |
| `NoFatigueCycles`          | A fatigue study sets neither a required life nor a load spectrum (warning).               |
| `FatigueMaterialsDiffer`   | A fatigue study over bodies of different materials: this build judges one.                |
| `StandardsFileInvalid`     | The company standards file has an error, so built-in defaults apply.                      |
| `BelowCompanyMinimum`      | The target safety factor is below the company standards' minimum.                         |
| `MaterialNotAllowed`       | The company standards forbid the assigned built-in material.                              |
| `MeshCoarserThanStandard`  | The mesh size is coarser than the company standards allow.                                |

### Proposals (WB-propose)

`study.apply {propose: true}` folds the commands like any batch and commits nothing: the reply
carries `proposal: {id, version}` (`dryRun` is true) and the snapshot's `proposal` holds the
commands, the items they add or change (the app draws them as ghost glyphs), the proposed setup's
`intent` and problems, and a `status`: `pending`, `accepted`, `rejected {reason}` or `stale`
(`session-core/src/proposals.ts`). A proposal belongs to the study it was made on: every session
change runs `dropMovedProposal`, so any other setup change (a command, undo, redo, import, open)
turns a pending one stale. `proposal.accept {id}` re-applies the same commands to that same study
as one undo step whose entries keep the agent as `author` and record the person as `approvedBy`;
anything but the pending proposal is `ProposalStale`. `proposal.reject {id, reason?}` changes
nothing. Both are in `HUMAN_ONLY_COMMANDS`, which only a person may send, from the Loadpath window
([Who is acting](#who-is-acting)). An agent or a script may undo an accepted change but not redo it:
that would put back an approval the person may have taken back. Each
change of state is a `proposal.changed` event; MCP `study_apply {propose: true}` waits for it as a
run waits for `job.ended`, then answers "still waiting", and the same call again attaches to the
same proposal (or gets its answer) instead of proposing twice.

### Who is acting

Who acts is decided by how they are connected, never by what they say. There are three kinds of
author, and a rule asks one question of them, `isPerson` (contracts `results.ts`), so a kind added
later is refused what only a person may do (`test/author-kind.test.ts` refuses a rule that asks for
an agent).

| Connected by                                                  | Acts as                   | Its token                                            |
| ------------------------------------------------------------- | ------------------------- | ---------------------------------------------------- |
| the Loadpath window                                           | a person (`human`)        | given to that page over IPC, never written to a file |
| the agent port: MCP and anything else holding the agent token | an `agent`, or a `script` | in the agent token file, readable by the user        |
| the command line, in the app or without it                    | a `script`                | the agent port's, in the app; none without it        |
| `loadpath serve`                                              | as the agent port         | in the agent token file                              |
| the web app from source (`loadpath serve --web <url>`)        | a person                  | only in the link it prints                           |

`startServer` takes `actsAs`, with no default. On the agent port an author is decoded with
`AgentPortAuthorSchema`, which cannot say `human` (nor use the name "You", the app's name for the
person at the window): a client that claims it gets `InvalidAuthor` and nothing runs. The window's
server takes a person and nothing else. The methods that speak for the person at the window
(`PERSON_ONLY_METHODS`: `select`, `viewer`, `recoveryRestore`, `recoveryDiscard`) answer an error on
the agent port.

Commands only a person may send are `HUMAN_ONLY_COMMANDS` (contracts catalog): `agents.pause`,
`standards.use`, `proposal.accept`, `proposal.reject` and `project.delete`. `personOnly`
(session-core `person-only.ts`) refuses them for anyone else before a handler runs, and
`approvedBy` can hold only a person. `apps/cli/test/person-only-routes.test.ts` is made from that
list and sends each one through every route that is not the window.

**Scripts.** A change made from the command line is a script's. The command line cannot tell a
person from an agent with a shell (a terminal can be faked), so it says neither. `--author Maya`
labels it: "Maya (script)" wherever the name shows, never an approval by Maya. In the app a script
has an agent's folder limits and stops when agents are paused. Without the app
(`scriptFiles: "any"`) its paths are not limited: that process can already touch every file its user
can, so a limit there would protect nothing. MCP without the app keeps an agent's limits.

**What an approval means, and what it does not.** "Approved by You" means the change was accepted
through a connection only the Loadpath window has. Loadpath closes its own doors to an agent: MCP,
the agent port, the command line and `loadpath serve`. It is not proof against a program running as
the same user, which can:

- write a study file by hand, `approvedBy` included. A study file is plain JSON and nothing in it is
  signed, so an approval in a file is a record, not evidence. Loadpath does not mark approvals read
  from a file as unverified.
- drive the screen: press Accept through the accessibility tree or with synthetic input.
- read the app's memory, or open the app with a debugging switch and take the window's token.
- run Loadpath's source with `serve --web`, or a changed copy of it, on a study of its own.
- edit the standards file a person chose, or the app's `preferences.json`.

Where an approval must stand up to that, keep it outside the computer the agent works on, such as a
review of the study file in version control.

### Review notes (WB-markups)

Review notes live beside the study in `<study>.loadpath.markups.json` (format `loadpath.markups`,
version 1, written to a temp file and renamed), never in the study file, its history, `revision`
or undo: the session keeps them as `Core.markups`, outside the study timeline
(`session-core/src/markups.ts`). Before the study is saved they wait in memory, and the first
save writes them. `markup.add {text, on}` takes a selector, an item id, a result spot (`"weakest"`,
`"max"`) or a point (the nearest face); `markup.reply {id, text}`, `markup.resolve {id}`,
`markup.reject {id, reason}` (the reason is required by the schema) and `markup.reopen {id}`
decide it. These five have the `review` access: allowed during a job, MCP category `change`, and
each emits `markups.changed`. `markup.list` is a look. One MCP tool, `markups`, sends all six.

A note stores what it was put on (`study/src/markup-anchor.ts`): face ids with their fingerprints
and its place in words, an item, or a result spot with its run's `finishedAt`. Where it is now is
worked out on every read, never stored: faces still there with the same fingerprints are
`anchored`; otherwise they re-match through `rematch.ts` (`matchMembersKnowing`, so a deleted hole
is not matched to its look-alike) and read `moved` when the match lies elsewhere, `waiting` when
it is a guess, `gone` when nothing matches or the item was removed. A note on a result spot is
`anchored` while its run is current and not stale, `stale` after. `anchorWords` says each status
as one phrase, and the snapshot, the app's pins and list, the report's "Review notes" section
(open notes only) and agents' replies all use it, so no face id reaches a person.

### Draft issues (WB-report)

`diagnostics.report { what, include? }` drafts a GitHub issue for the person to file
(`session-core/src/diagnostics.ts`): `what` (the title), the last failing command as sent and its
error (`Core.lastFailure`, set only by the session's `execute`), the mesher or solver log tail from
the error's `details.log`, the tools installed (`Solver.toolVersions`: Loadpath, ccx and the
linear solvers it links, Gmsh, OpenCASCADE) and the last run's stamp. The STEP file is only
listed in `attach`, for the person to drag in by hand, when `include` has `"step"`. The answer
(`IssueDraft`) is `https://github.com/Graydyne/loadpath/issues/new?title=…&body=…`; a link
longer than 8,000 characters carries a pointer instead, and the body goes to `loadpath-issue.md`
in the study folder (`file`). Nothing is sent: there is no network call, and the link is only
opened by the person. Every word passes `redact` (`session-core/src/redact.ts`) once, after it is
gathered: the home folder (as is, JSON-escaped, with slashes, in a file URL) becomes `~`, the
user name `<user>`, and the contents of every agent token file (and each token in them)
`<redacted>`. The link and the file take only the `Redacted` brand `redact` returns. The host
says what is private (`SessionConfig.privacy`; the server's `machinePrivacy` reads the home
folder, the user and the token files when a draft is made; the browser demo has nothing).
The access is `file`. MCP `report_export { issue }` sends it (no tool of its own); the CLI is
`loadpath report-issue <study>`, which opens and runs the study first so the draft holds the
failure.

## Adapters

Adapters do not import `@loadpath/contracts`: they take already-resolved numeric inputs, so they
can be built and tested alone. The server maps study → adapter input.

### `@loadpath/mesher-gmsh`

Python helper scripts (`packages/mesher-gmsh/python/*.py`) driven over stdin/stdout JSON, run with
`LOADPATH_PYTHON`. TS wrapper API:

```ts
importGeometry(stepPath, workDir): Effect<{ index: GeometryIndexRaw; tessellation: Tessellation }, MesherError>
mesh(req: { stepPath; workDir; globalSize: number; refinements: { faces: FaceId[]; size: number }[]; order: 2 }):
  Effect<{ mesh: VolumeMesh; quality: MeshQuality }, MesherError>
```

- `Tessellation`: per face, triangle soup `{ faceId, positions: Float32Array, normals, indices }`, for the
  viewport and picking.
- `VolumeMesh`: second-order tets (C3D10), `nodes: Float64Array (xyz)`, `elements: Uint32Array (10/elem)`,
  `faceNodeSets: Record<FaceId, number[]>` and `faceElementFaces: Record<FaceId, [elem, localFace][]>`
  (needed for pressure loads and per-face reactions), `surfaceTriangles` (outer skin as 6-node
  triangles → render as 4 linear triangles each) with node indices, for result display.
- `MeshQuality`: element count, node count, min/mean scaled Jacobian or gmsh SICN, fraction of
  elements below 0.2 and the centroids of the worst 20.
- `auto` mesh (`autoMesh(index, preset)`): global size = bbox diagonal / 40 (×2 coarse, ×½ fine);
  every concave cylinder or sphere face of radius below it (small holes, inside fillets) is refined
  on its own faces to its radius, and both faces of a wall thinner than two elements (opposing
  planar faces that overlap) are refined to half its thickness, within a budget of 150k quadratic
  tets for the whole mesh (tiny fillets are refined less first). A small hole never shrinks the
  whole part.
- Deterministic: the same request gives the same `mesh.bin`, byte for byte (the singularity
  re-solve and caching rely on it). Gmsh's high-order optimizer is not used (it orders its work by
  heap address); curved elements below quality 0.1 are straightened instead.

### `@loadpath/solver-calculix`

```ts
solveLinearStatic(req: {
  mesh: VolumeMesh
  material: { E: number; nu: number; density: number }
  supports: ({ kind: "fixed"; nodes: number[] } | { kind: "sliding"; nodes: number[]; normal: Vec3 }
            | { kind: "pinned"; nodes: number[]; axis: { origin: Vec3; direction: Vec3 } })[]
  loads: ({ kind: "faceForce"; faces: [elem, localFace][]; total: Vec3 }      // area-weighted, consistent
         | { kind: "pressure"; faces: [elem, localFace][]; value: number }
         | { kind: "gravity"; accel: Vec3 }
         | { kind: "bearing"; faces: [elem, localFace][]; axis; total: Vec3 }
         | { kind: "remote"; faces: [elem, localFace][]; point: Vec3; force: Vec3; moment?: Vec3 })[]
  ties: { sides: [[elem, localFace][], [elem, localFace][]]; gap: number }[]   // bonded, nodes not shared
  workDir: string
}): Effect<SolveResult, SolverError>
```

Server mapping: FaceIds are `f<gmsh tag>` and are identical between `importGeometry` and `mesh`
of the same file. Supports use `mesh.faceNodeSets[faceId]`, face loads use
`mesh.faceElementFaces[faceId]`; pinned/bearing take `axis` from the cylinder `FaceInfo`, sliding
takes `normal` from the plane `FaceInfo`. `GeometryIndexRaw` (adapter) has no `source`/`features`:
the server adds `source`, `@loadpath/study` derives `features`. Rigid-body motion is detected
before ccx runs (support-rank check per connected body), because SPOOLES returns garbage instead
of failing.

- Writes the `.inp` deck, runs `ccx`, parses `.frd` (nodal displacement, stress tensor) and
  `.dat` (reaction forces per support node set). Stress is extrapolated to nodes by ccx; also
  return per-element integration point peak for singularity analysis.
- Force on a face is distributed consistently over the face's quadratic elements (area weighted,
  not equally per node). Sliding = zero normal displacement (use `*EQUATION` or local transform
  for non-axis-aligned faces). Pinned on a cylinder = fixed radial + axial, free rotation about axis.
  Bearing = sinusoidal pressure over the half of the hole facing the load direction, solved so
  its resultant is exactly the force, also on part of a hole; a force along the axis, or one the
  selected faces do not face, is `BadRequest`. Pressure is written as exact consistent `*CLOAD`
  (ccx's own `*DLOAD` rule splits it differently on curved faces, which skews reactions at
  supported nodes). Remote = distributing coupling to `point`, as `*CLOAD`.
- Ties (`src/ties.ts`, assemblies spec 03) bond two bodies whose meshes do not share nodes: one
  `*TIE` per pair with `POSITION TOLERANCE` = gap + 0.25 × the slave side's element size, and
  `ADJUST=NO` when the gap is above 1% of it. The slave side is the smaller face; between faces
  of one size, the one no load or equation acts on, then the one a support holds (ccx leaves its
  held nodes out of the tie, so their reactions carry no tie force), then the finer mesh. Slave nodes ccx could not tie
  come from the log's "no tied MPC generated" warnings, never from the `.nam` file, into the
  required `SolveResult.tieMisses`; the server's `ties` check refuses a run that leaves more than
  1% of a slave face unconnected. The rigid-body check counts tied bodies as one.
- Free and contact pairs (assemblies specs 04 and 05). The mesh stays a function of the STEP file
  alone: bodies that touch share nodes, and a pair set free or to contact is separated after
  meshing by `unzip` (`packages/mesher-gmsh/src/unzip.ts`), which gives each side its own copy of
  the shared nodes (a node stays shared by bodies still bonded there) and returns the node pairs.
  The server does it in `solveRequest` (`apps/server/src/pipeline/interfaces.ts`), so face ids and
  the mesh cache never change with a connection setting.
- Contact (`src/contact.ts`): face-to-face penalty contact, one `*SURFACE INTERACTION` and
  `*CONTACT PAIR` per pair, `PRESSURE-OVERCLOSURE=LINEAR` with K = 10 E_soft / h_slave (the
  `PenaltySlope` brand: only `penaltySlope` makes one), stick slope K/100, `*FRICTION` only for
  μ > 0. The slave is the finer side, then the side no support holds, then the smaller. A contact
  deck runs in increments (`0.1, 1., 1.e-5, 0.25`, at most 200) with `*CONTROLS,
PARAMETERS=CONTACT` `, 0.` (no random removal of contact elements, spike
  `contact-determinism`), writes only each step's last increment (`FREQUENCY=1000`). A deck
  writes a first step when a part has a `twoStep` (a bolt's tightening, spec 09; a fit, spec 06):
  its `first` cards, the supports' reactions and each part's `firstOutput` in step 1, its `hold`
  cards in every step after (the type makes a first step come with its hold), then the loads. The
  runner splits the `.dat` at the first step's end (total time 1) and reads the first CONTACT
  block, so `SolveResult.firstStep` has the connectors, reactions and contact pairs when tightened.
  A body that
  only contact holds gets grounded `SPRING1`s at three nodes (k = 1e-6 E L) so its stiffness is
  not singular; their force is returned and judged. A contact solve uses SPOOLES: with PaStiX,
  ccx grew over the iterations until the memory cap stopped it (`iterates` in `src/solve.ts`).
  Readers (`src/readers/contact.ts`) take CF from the `.dat` statistics block (an open pair
  prints zeros and NaN, read as open), COPEN/CPRESS/CSHEAR/CSLIP from the `.frd` CONTACT block,
  increments and cut-backs from the `.sta` and the last iterations' contact-element counts from
  the `.cvg`; a missing block, a NaN where a number must be or a step short of its load is
  `ResultsUnreadable`. A step ccx gives up on is `ContactNotConverged`, never a linear-solver
  fault (no SPOOLES retry). The log is read as it streams (`onIncrement`), so clients see
  "Increment 6 · 80% of the load" (`Progress.increment`).
- The contact trust checks (`apps/server/src/pipeline/contact-checks.ts`, `judgeContact`, whose
  branded `ContactOutcome` is the only way contact numbers reach a summary): every step reached
  its load; overlap ≤ 0.1% of an element passes, ≤ 1% warns, more is solved once again ten times
  stiffer and then refused; a contact count still changing in the last iterations warns;
  stabilising springs carrying more than 0.1% of the load refuse ("slides" when friction should
  hold it); a pair that ends another way on the refined mesh warns. Each pair's CF counts on both
  bodies in `bodyBalance`. The physical state (closed, sliding, open) is reported, never judged:
  an open joint is a valid answer. The edge of a contact face is a `contactBoundary` singularity.
  `study.check` warns `FrictionNotGiven` for a contact pair without a coefficient (solved
  frictionless, never a guessed value) and `ContactUnheldBody` for a body only contact holds, and
  refuses contact in a type without contact (`ANALYSIS_KIND[type].contact`), naming static.
- Connectors (`src/connectors/`, assemblies specs 07 and 08): `SolveRequest.connectors` holds
  springs, rigid links and bolts. Every end is a linear rigid spider (`spider.ts`): for each face
  node, u_i − u_R − θ × (x_i − x_R) = 0 as `*EQUATION`, with a plain reference node R and a plain
  rotation node Θ whose translations carry θ, all numbered after the mesh by one allocator
  (`nodes.ts`). A spring is SPRING2 elements between the two spiders' R (axial, shear) and Θ
  (torsion, bending) nodes on local axes from `*ORIENTATION`, both spiders referenced at the
  spring's centre so a shear spring makes no couple. A rigid link is one spider over every face.
  A bolt is one B32 `SECTION=CIRC` shank (the diameter twice on the data line) from the head
  spider's R to the nut's, each spider tied to its end node (R's dofs 1 to 3 to the end's, Θ's
  translations to the end's beam dofs 4 to 6), with a free 1 mm stub of half the diameter at each
  end node: ccx keeps a rotational equation term only at a knot (spike `beam-rotation-equation`),
  so a rotational term takes a `KnottedBeamNode`, which only `shank.ts` makes with its stub. The
  spider's plain nodes are the dependent terms, never the knot: a knot is a nonlinear MPC, and a
  contact step, whose matrix ccx rebuilds as contact changes, cascades an equation that makes a
  knot dependent wrongly (a bolt between plates in contact never converged that way). A preloaded
  bolt (spec 09, `pretension.ts`) joins its head end through a pretension node instead: rigid
  across the axis and in rotation, a · (u_R − u_end) − u_p = 0 along it; a `*CLOAD` of the preload
  on u_p tightens it in the first step and `*BOUNDARY, FIXED` holds it in every step after. ccx's
  `*PRE-TENSION SECTION` through knotted beam nodes fails in a contact step for the same reason, so
  the pretension is Loadpath's own equation. While tightened the bolt holds its faces in five
  directions only (a coupling, not a join), so the faces it clamps must hold it along its axis
  (contact or a bond), or the rigid-body check refuses the run. `*EQUATION` text is
  written only by `src/equations.ts`, and `src/dependents.ts` refuses a dof two constraints make
  dependent (a support, an equation, a tie's slave that is also a spider node) before the deck is
  written. A spider leaves out nodes a support already holds (a pad's edge on a held face). What
  each connector passed is read from ccx's RF at its spiders' nodes (minus any load there), never
  from RF at a reference node (manual §7.80), into `SolveResult.connectors`; springs and bolts
  also return the printed motion of their second spider relative to their first. The rigid-body
  check joins the bodies a bolt or rigid link holds, and solves bodies a spring holds in some
  directions only together, with the spring's directions as coupling rows.
- Preloaded bolts on the server (`apps/server/src/pipeline/connectors/preload.ts`, `judgePreload`):
  the `preload` check passes when each bolt's tension at the first step's end is within 1% of its
  preload, its pretension node did not move between the steps (to the digits ccx prints) and the
  supports' total after tightening is within 0.1% of the preloads (a preload is internal); a
  missing first-step reading fails it, and a failed `preload` check refuses the run. Each bolt's
  row gains its preload and the tension reached; `joints` lists each interface a preloaded bolt
  clamps, with the clamp force when tightened and after the load (the pair's CF split by the
  pressure nearer each bolt), the joint constant C = ΔF_bolt / (ΔF_bolt + clamp lost) while
  closed, the textbook frustum C as a cross-check, closed, opening (pressed over 10% less of its
  area round the bolt) or separated (under 1% of its clamp left), and the friction utilisation
  where friction is given. Bonded faces have no clamp of their own and cannot open. The joint's
  state is physical: only the `noSeparation` criterion turns separation into a failed verdict,
  and bonded faces leave it unknown, so the verdict is not given.
- Nonlinear static (PRD H10, `docs/PARITY.md` ST-12). A static study's optional `nonlinear`
  settings (`plasticity`, `largeDeformation`, `unload`; absent on a linear study, so its file
  reads as before) become `SolveRequest.nonlinear` (`NonlinearControls`): a material with a
  `plastic` curve writes `*PLASTIC` (isotropic hardening: true stress against true equivalent
  plastic strain, the first point at zero), large deformation writes `*STEP, NLGEOM`, and every
  such step ramps its load in increments of at most 10% (`MAX_INCREMENT`, at most 500, cut back
  by ccx where one does not converge), with contact's controls too when there are pairs. Unloading
  is a last step with `*CLOAD, OP=NEW` (and `*DLOAD, OP=NEW` for gravity), supports and tightened
  bolts kept: ccx ramps the loads down over it. ccx keeps a step's print requests in the steps
  after it, so the loaded step's reactions, integration-point stresses and contact forces are read
  from the `.dat` up to its end (`datUpTo`) and its fields from its own `.frd` blocks
  (`parseFrd(…, step)`); the unload step gives the permanent set and residual stress
  (`SolveResult.nonlinear.unloaded`). PEEQ is the `.frd` PE block, read at the end (after
  unloading, it never falls). A request with a curve but no stepping is `BadRequest`; a step that
  stops short is `LoadNotReached` (contact's stays `ContactNotConverged`) with `stopped`, the step
  and the share of its load reached, from the `.sta`. An incremental solve uses SPOOLES (see the
  PaStiX note above). Plasticity needs a curve with its source for every material
  (`PlasticCurveSchema` on custom and company materials; library metals carry MIL-HDBK-5J's
  typical curve where it draws one, made from its Ramberg–Osgood n and yield by
  `rambergOsgoodPoints` and marked `basis: "typical"`; study.check's `PlasticCurveMissing`
  refuses one without, never an invented curve). On the server (`pipeline/nonlinear.ts`): hot
  spots are found and compared on the plastic strain once the part yields (`hotField`), so a
  singular edge's plastic strain is excluded as its stress is; the convergence check compares the
  peak plastic strain (a change under 0.02% strain is noise); the final model is solved again with
  the largest increment halved (`incrementSize`: 5% on the peak plastic strain, 2% on the largest
  displacement, else a warning); `increments` states the load applied in full; `curveRange` warns
  when the plastic strain passes the curve's last point (ccx holds the stress flat past it); with
  `NLGEOM` the equilibrium and body balance are read on the deformed part. A refused
  `LoadNotReached` run keeps `nonlinear.reached`, the share of the load carried: the limit load.
  A linear run whose element rotation passes 0.1 rad (`ROTATION_LIMIT`, where the elastica's tip
  deflection is 0.5% below the linear one) gets a `rotation` warning, `largeRotation`, and the fix
  `study.set` with large deformation. The verdict with plasticity judges plastic strain, not yield
  (`verdictOf`'s `plastic`): within the limit a yielded part is `yieldsLocally` with its permanent
  set in the headline, past it `fails`. The limit (`PlasticLimit`, contracts `plastic-limit.ts`)
  is the study's `maxPlasticStrain`, else each material's default: the lower of 5% (EN 1993-1-5
  Annex C, a steel rule) and half its cited elongation at break, or 5% said to come from steel
  when no elongation is cited. Each node takes its material's limit (a node two bodies share, the
  lower), and the node furthest past its own limit governs; the headline, the summary's
  `plasticStrain.limit`, the notes and the report say where the limit came from.
- The ccx log decides success, not the exit code (`src/log.ts`): a card or parameter ccx skipped
  is `SolverFailed` (ccx exits 0 and solves a different model), a nonpositive Jacobian names the
  element and where it is, and every other warning of a good run is returned in
  `SolveResult.warnings` for the quality block. A .frd or .dat with missing or NaN values is
  `ResultsUnreadable`, never zeros. See `docs/exemplars/freecad-fem.md`.
- `SolveResult`: `displacement: Float64Array (3/node)`, `stress: Float64Array (6/node: xx yy zz xy yz zx)`,
  derived `vonMises`, `principal (3/node)`, `reactions: { support index → Vec3 total }`,
  `appliedTotal: Vec3`, `nodalReactions` and `nodalLoads` (node index → Vec3, for moment
  balance), `warnings` (ccx warnings of a good run), solver log tail, wall time and stage
  timings (also written to `job.timings.json` in the work directory; `bun run bench:timings`
  reads them).
- Threads: every ccx a process starts holds its threads from one pool of cores (`src/cores.ts`,
  `solverCores`): 8 per solve by default, never more than the pool, and a solve waits for its
  threads rather than oversubscribing, so a sweep, the singularity re-solve and the benchmark
  suite share the machine. `LOADPATH_SOLVER_CORES` sizes the pool; the root `vitest.config.ts`
  sets it to 1 per test worker so a whole `bun run test` stays within the cores.
- A singular stiffness matrix (unsupported body) is reported as `SolverError{ code: "RigidBodyMotion" }`
  with a fix, never as numbers.

## Results and quality (M4, M11, M13, principle 1–2)

`results.summary` returns `ResultSummary`, a union tagged by `analysis` with one member per study
type. The common part (status, verdict, quality, mesh, units) is in every member; the static
member is shown below, and `staticResultsOf` gives the static solve inside a static or thermal
stress summary. The quality block is part of the type, not optional; there is no API that returns
numbers without it.

```ts
interface StaticSummary {
  analysis: "static"
  status: "ok" | "warning" | "refused"
  verdict: {
    outcome: "holds" | "fails" | "yields" | "buckles" | "unchecked" | "refused" // pass follows from it
    headline: string // holds or not, safety factor, deflection limit
    detail: string // one short sentence: where it is weakest (or why there are no numbers)
    pass: boolean | null
    // The largest displacement over the part's size; null when refused or kept before it was judged
    motion: { kind: "none" } | { kind: "small"; share: number } | { kind: "large" } | null
    notes: string[] // short sentences said nowhere else: printed material, no target set, what to try
  }
  quality: {
    badge: "green" | "amber" | "red"
    checks: {
      id: "equilibrium" | "mesh" | "singularity" | "convergence" | "rigidBody" | "solver"
      status: "pass" | "warn" | "fail"
      message: string
      value?: number
    }[]
  }
  peaks: {
    // Where the part is weakest: the trusted von Mises peak, which is also the lowest safety
    // factor. The verdict ("Weakest at …"), the Max/Min callouts, results_* replies, the report
    // and view.focus "weakest" all read this one point. Null exactly when vonMises.value is.
    governing: { at: Vec3; region: string; faces: [FaceId, ...FaceId[]] } | null
    vonMises: {
      value: number | null
      unit: "MPa"
      trusted: boolean
      min: { value: number; at: Vec3; region: string } | null // legend Min marker
    }
    displacement: {
      value: number | null
      unit: "mm"
      at: Vec3
      region: string
      min: { value: number; at: Vec3; region: string } | null
    }
    safetyFactor: { min: number | null; target: number | null } // at peaks.governing
  }
  reactions: { itemId: string; name: string; force: Vec3; magnitude: number }[]
  appliedTotal: Vec3
  mesh: { nodes: number; elements: number; size: number }
  run: RunInfo // the toolchain stamp, and what changed since the last run (below)
  singularities: {
    at: Vec3
    region: string
    edge?: EdgeId
    growthPct: number
    why: string // one short sentence
    advice: string // one short sentence
  }[]
  units: { length: "mm"; force: "N"; stress: "MPa" }
}
```

- **Toolchain stamp (WB-toolchain).** `run.toolchain` (`ToolchainStamp`, contracts
  `toolchain.ts`) names the tools behind the numbers, every value typed: the Loadpath version
  (`LOADPATH_VERSION`, the server package's), ccx's (`ccx -v`, `solver-calculix/src/version.ts`; null when it prints none: the probe's
  error type is `never`, so recording the toolchain can never stop a run),
  the linear solver the final solve used (`SolveResult.solver`; null when the run was refused
  before ccx ran), Gmsh's and OpenCASCADE's (from the mesh helper's reply), the element type
  (`C3D10`) and the mesh size. The session keeps the last run (`Core.lastRun`: stamp, trusted
  peak, a key of the setup it solved) and writes it beside the study file on save
  (`<study>.loadpath.toolchain.json`, read on open). A rerun whose toolchain differs (any field
  but the mesh size, which follows the setup) carries `run.change`, and `summaryRunChange` words
  it, in the summary text and with the report's verdict: "Since the last run the toolchain
  changed (linear solver SPOOLES → PaStiX); the trusted peak moved from 120 MPa to 123 MPa
  (+3%)." When the setup changed too it says so. Sweeps compare with nothing.
- **Equilibrium** (`packages/solver-calculix/src/equilibrium.ts`, shared by the server, the solver
  tests and the solver bench): force and moment balance of the applied nodal loads and the nodal
  reactions. Force residual |Σ F| / S, moment residual
  |Σ (x − c) × F| / (S · L), with c the centroid of the mesh nodes, L its bounding-box diagonal and
  S = max(Σ |applied|, Σ |reaction|), a sum of magnitudes (never the magnitude of a sum, which is
  rounding noise for a self-balanced load such as a torque or opposing pressures). The larger
  residual ≤ 0.1% → pass, ≤ 1% → warn, else fail (refused). Scales are a branded `Scale` type, so
  a residual cannot be divided by an unchecked quantity.
- **Connectors** (`apps/server/src/pipeline/connectors/connectors.ts`, assemblies specs 07 and 08):
  the summary's `connectors` rows, one per spring, rigid link and bolt (a bolt item over several
  hole stacks has a row per stack): force and moment on its second end, axial (+ in tension),
  shear, the larger end's bending moment, torsion, stretch, and for a bolt its size, class,
  stress F/A_s + 32M/(π d_s³) and safety factor against the class's proof stress (none, and
  "not judged", for a bolt in compression). The `connectors` check: each connector's ends cancel
  in force and moment, and a spring's second end carries its stiffness times its printed
  motion (to the printing's precision), within 0.1% (warn to 1%, refused above). Spider nodes
  count as joint nodes in `bodyBalance`, so each body balances with what its connectors pass it
  and nothing is counted twice globally (connector forces are internal to the equilibrium
  check). A spider's edge is a singular boundary (`connectorBoundary`, a rigid hold): plate
  stress at a bolt head is excluded and said so. A bolt weaker than the part governs the verdict.
- **Singularity**: after the main solve, re-solve with local refinement (½ size) around the top
  stress hot spots and every place the verdict may be read, taking near-equal spots whole so the
  verdict never depends on how the mesh is numbered (RESULTS-METHOD.md, "Ties"). A hot spot whose peak grows > 10% and sits on a `sharpConcave` edge or a
  support/load boundary is a singularity: its value is excluded from `peaks.vonMises` (`trusted:
false` if the global peak is one) and the verdict explains it and suggests a fillet (scenario 5).
- **One source for every number.** The pipeline finds each field's extremes once per run
  (`apps/server/src/pipeline/extremes.ts`): over the surface (skin) nodes, the only place a
  picture or a person can point at, and for stress fields (von Mises, principal, safety factor)
  over trusted nodes only. The summary's peaks and `min` locations, the snapshot's field
  `range`s (the UI legend) and the rendered Max/Min callouts (same skin vertices, same trusted
  mask) all read them; nothing recomputes its own. A test asserts that summary, render, probe at
  the minimum's location and snapshot range agree within the digits shown.
- **Peaks.** `vonMises.value` is the **trusted** peak: the largest nodal von Mises on the surface
  outside every excluded singular region (`null` when no trusted node exists). `min` is the
  lowest trusted value and where it is (`null` when refused); `displacement.min` likewise. `trusted: false` means the
  convergence check failed (the trusted peak still moved more than 10% on refinement), not that
  the value includes a singularity. `displacement.value` is `null` when the summary is refused
  (no numbers exist); `region` is then `""`. There are no placeholder numbers.
- **Region names** are words from derived features and geometry (`@loadpath/study` `places.ts`,
  branded `PlaceName`): plates are found as opposite parallel planar faces and called the base,
  wall, tab, plate or beam; holes and bosses by where they sit in their plate ("the front hole in
  the base"; `hole1` is a handle for commands, not words). Recognised features are said by what
  they are, nearest feature first: "the large bore", "the bolt hole at 2 o'clock around the large
  bore", "the floor of the pocket next to the small boss", and a fillet by the features it joins,
  "the front R20 mm fillet where the beam meets the small boss" (`recognise.ts`, `group-words.ts`,
  `face-roles.ts`; see docs/exemplars/build123d-naming.md). Examples: "the top of the base, next to the
  front hole", "the inside corner between the base and the wall", "the edge of the front hole on
  the top of the base", "the R5 mm fillet where the base meets the wall", "the corner where the top of the wall,
  the outer face of the wall and the −X side of the part meet". Raw face ids (`f12`) never appear
  in verdicts, check messages or regions; tests assert no text matches `/\bf\d+\b/`. The agent
  cursor says faces through the same namer (`facesPlace`), never a selector such as `faces.-Z`.
- Safety factor = yield / von Mises (nodal), minimum over trusted surface nodes; `at` is where.
- `results.probe { at: Vec3 | selector }` → values at a point (interpolated) or min/max/mean over
  faces (`PointProbe | RegionProbe`). Each carries `trusted`; `trusted: false` comes with
  `untrustedReason`, naming the nearest excluded singularity (the type has no untrusted value
  without a reason). A point is trusted when the node of its element nearest to it is. Face
  statistics leave excluded nodes out; when every node is excluded they cover all nodes and are
  `trusted: false`. Every probe also carries `error`, the Zienkiewicz–Zhu error indicator (a
  ratio to the part's mean stress, never a percentage; `apps/server/src/pipeline/stress-recovery.ts`,
  docs/RESULTS-METHOD.md).
- `results.render { field: "vonMises" | "displacement" | "safetyFactor" | "error" | "mesh" | "setup", stress?: "averaged" | "element", view: "iso" | "+X" | …, deformed?: number, width, height }` →
  (`stress` is for von Mises only, and the decoder refuses it with any other field; "element" draws
  the unaveraged `vonMisesElement` field. The summary's peaks carry `vonMisesElement` and `error`,
  and the convergence check names the region where the error is largest.)
  `{ mimeType: "image/png", base64, field, view, width, height, annotations }`, produced
  headless by `@loadpath/viewport/headless` (pure-TS rasteriser, same colormap as the UI) so
  agents and reports get images without a GPU. `annotations` lists, as text, what the image
  says: `title` lines, `legend { heading, range, ticks }` (ticks from the top of the bar), `callouts { text, at }`, `notes` and
  setup `key` entries, so an agent can check an image without reading pixels.
  - Presentation follows SolidWorks Simulation and is one typed table,
    `RESULT_FIELD_PRESENTATION` in `@loadpath/viewport` (`fields.ts`): legend headings
    "von Mises (N/mm^2 (MPa))", "URES (mm)", "Factor of Safety"; title
    "<study name> · Stress1 (-vonMises-)" (study name defaults to "Static study"), one line.
    Under the legend, short notes in normal ink, the same words as the app's legend: "Yield 276
    above scale" (or "below scale"), "Hatched: singular, peak 118.8", "Deformation scale 47.6".
  - **One plot model.** `plotModel` in `@loadpath/viewport` (`plot.ts`, pure) decides everything a
    result plot shows: legend range, inversion, per-vertex colour coordinate `t`, ticks and their
    labels, callouts, the yield marker, notes and the hatched mask. The app viewport and legend
    (`apps/web` `lib/plot.ts` is a thin adapter), the headless renderer (`renderImage({ plot })`)
    and the server all draw from it, so they cannot drift. Singular fields (vonMises,
    safetyFactor) need the trusted mask and singularity points (`PlotInput` will not compile
    without them); the range uses trusted vertices only. Factor of safety runs from its trusted
    minimum (red, as SolidWorks scales from the minimum) to max(2·target, 2·minimum) (the target
    is 1 when unset), blue at the cap and above (drawn blue, not grey, with "Above 4: shown
    blue"), and the target marked like the yield ("Target 2 below scale" on a part that passes) (`model.barColour` maps bar position to colour, so
    both legends draw the same bar); displacement starts at 0. Callouts quote the summary's extremes (`summaryExtremes`), anchored
    to the nearest surface vertex, only the extreme that matters (`callouts` in `fields.ts`):
    "Max 274.1 MPa" for stress and displacement, "Min 1.44" for the factor of safety, in the
    legend's number format (`legendFormat`); notes use `formatNumber`. Excluded regions are
    hatched grey, labelled "Singular 1", "Singular 2". An extreme hidden in the chosen view
    becomes a note ("Max 48.64 MPa, hidden in this view") instead of a leader to the wrong spot.
  - **Section views.** `results.render { clip }`, `results.list { section }` and
    `view.set { clip }` (null removes it) cut the part with any plane. `normal` is an axis
    ("+Z") or a vector and points at the side cut away, so the camera looks at the cut face from
    there; `at` places an axis plane in mm (the middle of the part's extent when neither `at`
    nor `through` is given); `through` passes it through a point, a spot of the run
    ("weakest", "max") or a selector's centre, and a selector of flat faces facing one way
    gives the plane itself when `normal` is left out (a curved face without a normal is
    refused, in words). The session places every section before it reaches a renderer or the
    app (session-core `placeClip` → `PlacedClip`: `through` a point, with its `label`, "the
    weakest spot"), so the app and the headless renderer cut at the same place; contracts
    `flatFacesPlane` and `sectionPlace` give the face plane and the words both use. The app's
    "Section through weakest spot" places the same section from the snapshot's governing
    point with the cut face toward the camera, and "Section in this face's plane" from the
    selected faces. `results.list { section }` lists one row per point where the plane crosses
    an element edge (blended from the volume nodes, as the cap's colours are), and a probe on
    the app's cut face (lib/section-probe) anchors to the same volume nodes, so it reads what
    `results.probe` and the list read there. The plane, its
    caption ("Section at z = 10 mm", "Section through the weakest spot, across y") and the cut
    face come from one module,
    `@loadpath/viewport` `section.ts`, used by the app and the headless renderer alike, in the
    undeformed configuration. The cut face is not hollow: `sectionCap` slices the solved
    C3D10 volume (each element split into 8 linear sub-tets through its mid-edge nodes, the
    octahedron along its shortest diagonal, then marching tetrahedra), and every cap vertex
    blends the two nodes of its cut edge, so the face shows the volume field (Lamé's gradient
    through a wall) on the plot's own scale (`PlotModel.tOf`), hatched where the stress is not
    trusted. The headless renderer clips the skin triangles (skin vertices keep their indices,
    so callouts still point at them) and a callout on the removed side becomes a note ("Max
    90 MPa, cut away by the section"). The app discards the removed side in the part and edge
    shaders (`setPartClip`, `setEdgeClip`) and draws the cap as its own mesh from volume blobs
    it fetches only while a section is open. A run publishes them with its results:
    `snapshot.results.volume` (`VolumeRef`: node positions, 10 node ids per element, nodal von
    Mises, displacement, its magnitude, factor of safety and trusted mask), null for a run
    without one (the in-browser demo), where the Section button says why it is off.
- **Comparing two runs.** The session keeps the good run before the last one (`core.previous`,
  session-core `compare.ts`): a new run makes the last one previous and releases the one before
  it, a sweep never touches it, and opening a study drops both. Each run publishes its fields in
  a blob group of its own (`results-<n>`), so the previous run's stay served; a run whose fields
  are over 256 MiB keeps only its numbers. `results.compare` → `RunComparison` (both runs' verdict
  and peaks, each change "peak stress 180 → 120 MPa (−33%)", one sentence, `sameSetup`,
  `sameMesh`, and `differenceUnavailable` in words), built once by contracts `compareRunBriefs`;
  `results.summary` carries it as `compared` and the snapshot as `previousResults` (blobs and
  comparison). `results.render { compare: "side-by-side" }` draws one PNG of two panes, each run
  captioned with its verdict and peak (`runCaption`), on one legend range (`sharedRange`, the span
  of both automatic ranges; a set range applies to both) and one camera (each pane also fits the
  other run's points). `compare: "difference"` draws this run minus the previous one node by node
  on a diverging scale (`differencePlot`), only when the two meshes are the same (`Solved.meshKey`,
  a hash of node coordinates and connectivity); otherwise it refuses with that sentence. The app's
  Compare with previous run (and `view.set { compare }`) shows the same two plots in one canvas
  drawn twice through one camera, with the same helpers.
- **The study keeps up with the design** (session-core `follow.ts`, `run-log.ts`, contracts
  `design-diff.ts`). The session watches the folder of the part's STEP file (Effect
  `FileSystem.watch`; a rename-over write counts), looks once the watch is installed and whenever
  the file's size and time differ from the last look (checked every `checkMs`, 2 s, because
  macOS starts a folder watch a moment late and drops events when busy, so a change it never
  reports is still caught), waits until the file's size and time stay the
  same for `settleMs` (400 ms) and it reads as a whole STEP file (`ISO-10303-21;` first,
  `END-ISO-10303-21;` last), and compares its sha256 with the part the study holds. A real change
  is the snapshot's `follow.changed` and a `part.changed` event; putting the file back clears it.
  `study.run { reimport: true }` reads the file again through `geometry.import` (every support,
  load and named set re-matches; one that is ambiguous or lost is a check error, so the run stops
  with its fix and nothing is guessed) and runs, as one job; with the file unchanged it is a plain
  run. `study.follow { autoRerun }` (control access, allowed during a job) makes a change do that
  on its own, once per file contents, as the person who turned it on. It is kept beside the study,
  never in it, so turning it on leaves the results current. Every run appends a `RunRecord`
  (verdict numbers, weakest spot in words and, on a part of several bodies, the body it is in; the mass, each body by its own material; trust, the part's sha256) to the run log, the
  last 10 in `<study>.loadpath.results/follow.json`. `verdictDiff` words the last two: "Safety
  factor 2.40 → 1.90 (target 2): now fails. The weakest spot moved from … to …. Mass 182 g → 171
  g. Trust: unchanged (trusted)." Summaries carry it as `diff` (the snapshot, `results.summary`,
  `study.run`, `run.finished`); the CLI and MCP text, the report's verdict notes and the app's
  verdict card and activity rows say it as `diffLine` ("Since the previous run (the part
  changed): …"). The MCP server adds a change to the part's file, and a run it caused, to the
  agent's next reply (`part-changes.ts`).
- **The design loop** (contracts `goal.ts`, `candidates.ts`, `candidate-line.ts`; session-core
  `candidates.ts`). A study may have a goal, `analysis.goal`: minimise or maximise one quantity
  the study type produces (`GOAL_OBJECTIVES`: mass, peak stress, displacement (optionally at a
  point), safety factor, first frequency, buckling load factor). Each type's schema admits only
  its own objectives, so a frequency study cannot store "minimise peak stress"; `study.goal
{ goal | null }` (setup access, so it goes through `study_apply`) refuses one the type does not
  produce, and a type change keeps the goal when the new type has it and otherwise says it was
  dropped. The constraints are the study's own criteria (`goalLimitsOf`: target safety factor,
  displacement limit, minimum frequency, minimum load factor, plus the floor of 1 every stress or
  buckling verdict holds unasked), so a goal never disagrees with the verdict. While the study has
  a goal, every run of a new version of the part (not a sweep variant) is measured once into a
  `CandidateRecord`, keyed by the part's sha256 (the same version run again keeps its number): mass,
  safety factor, peak, displacement, the probe value for a goal at a point, first frequency or load
  factor, the trust badge and the failed checks in words. `judgeCandidates` judges the records
  when read, against the goal and criteria as they are now, so a new goal re-ranks without a run:
  a candidate is eligible when it is trusted or trusted with caveats and meets every constraint,
  and the best is the best eligible one. A run whose every hot spot is a sharp corner has no
  trusted peak and so no safety factor, and cannot count; nor can one whose verdict
  fails (criterion-ranking.ts keeps the verdict, its criteria and each measured value, and judges
  them again when a target changes), one that moves further than its analysis can follow, or one
  recorded before its verdict was. The list is kept beside the study in
  `<study>.loadpath.results/candidates.json` (written after each run and on save, read on open,
  at most 200, the best never dropped). Summaries carry `design` (`standingOf`: "Candidate 6:
  212 g, safety factor 2.04 (target ≥ 2). New best, 9% lighter than candidate 4." or "Candidate 7
  would be lighter (198 g) but isn't trusted: its peak sits at a sharp corner, …"), which the CLI
  and MCP text print under the verdict diff and the app's verdict card shows; the snapshot's
  `design` is the whole list, printed by `study_snapshot` and shown as a table in the verdict's
  details. Loadpath never rewrites the CAD: the best is named by its file, run time and the first
  12 digits of its sha256 to export again, and when its results are the kept previous run the app
  offers Compare. A goal is left out of `setupKey`, so setting one leaves the results current.
- `results.list { target | path: { from, to, points? }, fields?, format?: "json" | "csv" }` →
  a table (`ResultsListed`): along a straight path, `points` evenly spaced (21 unless given, at
  most 501) and read inside the element each falls in, as `results.probe` reads a point; or at
  every node of a target's faces (at most 20,000 rows). Columns are `distance` (paths), `x y z`,
  the fields asked (`vonMises`, `principalMax|Mid|Min`, `displacement`, its components,
  `safetyFactor`; von Mises and displacement unless given) and `trusted` on every row, each
  with its unit; the CSV header reads "von Mises (MPa)" and numbers are written by
  `formatDataNumber` (6 significant digits, no grouping). A point farther than a quarter of the
  mesh size from every element is outside the part: its cells are empty and a note says how
  many. The MCP tool `results_list` replies CSV after the verdict line unless asked for JSON;
  the app's List values dialog shows the same rows and copies or saves the CSV.
  - Viewport colours live once, in `VIEWPORT_TOKENS` (`@loadpath/viewport` `tokens.ts`): the
    headless themes derive from it, the app's three.js colours import it, and
    `scripts/generate-tokens.ts` writes the `--vp-*`, `--fixture`, `--load` and `--fail` CSS
    variables to `tokens.css` (imported by `apps/web/src/styles.css`; a test fails while stale).
  - Setup glyphs (fixtures green, loads magenta) are drawn only on visible parts of their
    target faces; the key says how many target faces are hidden ("Fixture (1 face hidden in
    this view)").
  - An under-held setup (`UnderConstrained`) is drawn as the app draws it while that problem's
    row is hovered: a ghost outline of the part slid or swung along each free motion
    (`Problem.motions`, with `vector` and a turn's `through`), an arrow or arc in the fail
    colour, and the sentence "Free to slide along X and turn about Z." in the key and
    `annotations.notes` (`@loadpath/viewport` `free-motion.ts`, shared with the app).

## Core service (`apps/server`)

A library first, a process second. The session itself (command handlers, jobs, history, agents)
is `@loadpath/session-core`, which imports nothing from Node: it takes its host's capabilities as
services (Effect's `FileSystem`, `Path` and `Clock`, and its own `Mesher`, `Solver`, `Renderer`
and `Blobs`). `createSession` runs it on Node layers (`apps/server/src/node-layers.ts`: gmsh,
CalculiX, the headless renderer, the disk); the web app's in-browser demo runs the same core on
in-memory layers with a canned mesher and solver (`apps/web/src/client/mock/demo-layers.ts`), so
the demo answers every command in the server's words. `apps/web/test/contract.test.ts` runs one
script through both and compares replies, events, history and problems line by line; a lint rule
and a bundle test keep Node modules out of the core and the web build.

```ts
createSession(opts: {
  workDir: string        // study folder: relative geometry and study paths resolve against it
  tools?: ToolPaths      // ccx, python, gmsh, gmshHelpers, resolved by the host (resolveTools); any left out are resolved once here
  scratchDir?: string    // meshes and decks; default a fresh OS temp folder
  sweepLimit?: number    // largest study.sweep accepted; default 25
  allowedRoots?: string[] // folders besides the study folder that agents may write (no write limit set)
  agentFolders?: { read: string[] | null, write: string[] | null } // the only folders agents may read / write in; null: no limit
  guardedFolders?: string[] // folders no agent may read or write; default Loadpath's own (~/.loadpath, the app's user data)
}): Session
session.connect(): SessionClient   // one live connection: { execute, close }; agents on it count as connected
session.execute(command: unknown, author: Author): Promise<CommandResult>   // decodes, validates, applies
session.subscribe(listener: (e: SessionEvent) => void): () => void   // returns unsubscribe
session.snapshot(): StudySnapshot   // everything the UI needs to draw: tree, geometry tessellation ref, results ref
session.selection(): SelectionView  // the user's selection in the app, in target words
```

The app reports the user's selection (picked faces, the tree item being edited) on its connection
(`client.select(selection)`, RPC `select`). It is UI state: not in the study or history, and gone
when that connection closes. `SelectionView` names every derived feature whose faces are all
selected (`hole1`, `face.top`; largest first), each other face by id, and the item with its label.

`SessionEvent`: `command.applied { entry }`, `run.progress { author, progress }`,
`run.finished { author, summary }`, `run.failed { author, error }`, `run.cancelled { author, kind: "run" | "sweep", by }`
(every run event names who started the run as `author`; `by` is who cancelled it), `job.ended
{ author, kind, outcome: "done" | "failed" | "cancelled" }` (the session's job ended and it is idle:
sent after the job's own events and before its reply, for every job), `geometry.changed`, `selection.rematched`,
`study.changed { reason: "open" }` or `{ reason: "undo" | "redo", by, entries }` (the whole study
was replaced: clients re-read the snapshot; an undo or redo names who moved it and the history
entries moved), `command.read { cmd, author, faces, at?, place? }` (a look command answered:
`geometry.query`, `study.check`, `results.summary`, `results.probe`, `results.render`; nothing
changed and the snapshot is not rebuilt, so clients can show where an agent is looking),
`agents.paused { paused, by }`, `agents.connected { connected }`, `view.focus { author, at,
faces, camera }`, `view.turn { author, view, camera }`, `view.set { author, ...settings }`,
`probe.pinned { author, at }` and `selection.set { author, faces }`. Events are returned in the
command's `events` and pushed to subscribers.

**The user's view.** `view.focus { target: "weakest" | "max" | item id | selector }` shows the
user a spot (the verdict's "Show weakest spot"): the app eases its camera there, from a direction
the part does not hide it from, with the whole part still in view (`spotFrame`, which
`results.render { frame: "weakest" }` follows too), and the agent cursor lands on the point and
says its place ("showing you the weakest spot, the underside of the base"). A spot lights up no
face; only a target that is faces does; `view.focus { view: "iso" |
"front" | ... | "fit" }` turns to a standard view. `view.set { plot?, deformed?, animate?,
meshView?, colormap?, banded?, edges?, probes?: [], verdictDetails?, clip? }` draws the results as the
app's menus do. `selection.set { target }` selects faces in the app, in view.focus's target words.
`results.probe { pin: true }` also puts a probe marker up, and `results.probe { at: "weakest" }`
probes the spot view.focus finds (`resultSpot`, one resolver for every command that takes it). None of them changes the study. Every
UI command maps to a catalog command or is app chrome on a short, reasoned list
(`apps/web/test/agent-parity.test.ts`), so a new button cannot leave agents behind. An app
reports on its connection that it shows a viewport (RPC `viewer { cameraTouched }`), and again
when the user moves the camera; for `CAMERA_GRACE_MS` (3 s) after that, `view.focus` leaves the
camera alone and replies `camera: "held"` (Pascal's follow rule). With no app connected the reply
is `camera: "no-app"` / `app: "no-app"`, not an error. Whether a point is hidden from a view is one
function, `hiddenFrom` (`packages/viewport/src/visibility.ts`): the app's callouts and camera use
it, and a test holds it to the headless renderer's "hidden in this view".

**Busy.** While an import, `study.open`, `study.run` or `study.sweep` is in progress, only reads
answer (`geometry.query`, `study.check`, `results.summary`, `results.probe`, `results.render`,
`study.save`); every other command fails with `Busy`, whose message names the job and stage and
whose fix says, in terms every client has, how to know it ended: the `job.ended` event, or for a
run `results.summary`, which waits for a run in progress and answers with its result. The MCP tools
await `job.ended` (a bounded time) after a Busy refusal and send the command once more.

**Progress.** `progress` has one meaning everywhere: `{ stage, withinStage, overall }`, both
fractions 0..1, made only by `progressOf(stage, withinStage, part?)` in contracts. Solvers report a
stage and how far into it; a sweep places each variant's run as `{ index, of }`; every surface (the
Run area, MCP progress notifications, the CLI) shows `overall`, which never goes back within a job.
The snapshot's busy `run` carries the same `progress` (null until the job reports).

**Snapshot order.** A snapshot names its session (`session`, new at every start) and a `version`
that counts within it. Clients compare snapshots only with `snapshotOrder`; one from another
session (the server restarted) replaces what the client held, run and activity included.

**Jobs.** The session owns its one long job (import, open, run, sweep): a forked fiber held in
the session's `JobState`, with a `Deferred` that every caller awaits. `setJob` (session-core
`jobs.ts`) is the only writer of the job state, and every job's end is announced as `job.ended`. A `study.run` or
`study.sweep` identical to the job in progress attaches to it and answers with its result
instead of `Busy`. `study.run` answers `{ outcome, summary }`: `"solved"` when it ran or attached to a solve,
`"alreadyFresh"` when the results are fresh for the current study (same setup and mesh settings)
and it answers them again without solving or emitting events, so a client that
asks again after "still running:" never solves twice; only a changed study solves again; `results.summary` during a run does the same. After a run that failed or
was cancelled, `results.summary` answers with that run's error until a run succeeds or another
study is opened. Progress reaches clients only as `run.progress` events and the snapshot's
`run`; no client keeps its own copy of a job (the MCP tools wait a bounded time on the command
itself, then answer "still running:" from the snapshot).

**Paths.** Relative paths resolve against the study folder. A person's own actions are never
limited, nor is the command line without the app. Every path an agent's command names, or a
script's in the app, is checked in session-core `paths.ts`, after links
and `..` are resolved (`realPath` of the path, or of its nearest existing folder for a new file),
so a link inside the study folder that points outside it is outside. By default an agent may read
any file (`geometry.import` and `study.open` overwrite nothing, so it may import a part from the
user's Downloads) and may write (`study.save`, including over the open file, `study.copy`,
`report.export`, `results.export`, `geometry.heal`'s healed part, a sample's copy; `results.render`
returns its picture and writes nothing) only inside the session's `workDir`, an `allowedRoots`
folder (`--allow <dir>`), or the folder of a study file a person opened or saved. Opening a study
from elsewhere does not let an agent write next to it.

A company can limit agents further (`agentFolders`): the only folders they may read in, and the
only ones they may write in, which replace the study-folder rule. For each of read and write the
first source that sets it wins: `LOADPATH_AGENT_READ` / `LOADPATH_AGENT_WRITE` (folders separated by
the platform's path-list separator), then `--read-root` / `--write-root` on `loadpath serve` and
`loadpath mcp --headless`, then the desktop app's `preferences.json` `agentFolders`. A bridged
`loadpath mcp` is limited by the app's own settings. Loadpath's own folders (`guardedFolders`:
`~/.loadpath` and the app's user data, where its settings and agent tokens live) are never an
agent's to read or write, so an agent cannot widen its own limits. The workspace checks project
renames and duplicates the same way (`Session.agentPath`); `standards.use` and `project.delete`
are human-only. `apps/server/test/agent-folders.test.ts` lists every command whose schema names a
file and fails when a new one is not checked. An agent's `study.open` (and so `tab.open` and
`project.open`) also checks the part the study links to, resolved the same way, so a study inside
the read folders cannot bring in a part from outside them. The projects folder's autosave is not
limited: it is the app's own save into the folder the person chose, also for a project an agent
created.

A refusal is `PathOutsideStudy` in words the agent can act on, with folders written from the home
folder ("Loadpath may only write inside ~/Studies, so it did not write report.html."; fix "Choose a
path inside ~/Studies, or ask the user to allow the folder."); the full path, where its links lead
and the allowed folders are only in `details` (`{ path, resolved, access, allowed }`). An import or
open checks inside its job, so a refused one leaves the study, its history and undo as they were.
The snapshot's `agentFolders` carries the limits; `agentFoldersLine` in contracts says them in one
line, which the Connect dialog shows ("Agents may read any file and write only in the study
folder.").

**Cancel.** `study.cancel` stops the running `study.run` or `study.sweep`. It is allowed while
Busy, from people and agents, and is never recorded in history. The session aborts the job's
`AbortSignal` (`AnalysisInput.signal`), which interrupts the mesher and solver effects: their
child processes are killed and the solver's per-folder lock is released. (The job's fiber is
interrupted, which aborts that signal and waits for the work to stop; `study.cancel` answers
once it has.) The job's scratch
folders are then removed, `run.cancelled` is emitted, and the run's own reply fails with
`RunCancelled` (retry `never`: ask the user before running again). With nothing to cancel it
fails with `NothingToCancel`, also when the run finished while the cancel was on its way: the
cancel answers with what happened, and the finished run keeps its fresh results. The MCP tool is `study_cancel`; in the CLI, Ctrl-C during a run
cancels it, and a second Ctrl-C quits.

**Kept results.** A run that fails or is cancelled never clears the last good result. The
snapshot's `results` keep it, with `stale: true` and `staleReason` set to "Last run failed: …",
"Last run was cancelled." or "The study changed after this run.". A successful run or a newly
opened study clears the reason. Result reads (`results.probe`, `results.render`) still refuse
only when the study changed (`ResultsStale`).

**Verdict.** `verdict.outcome` is one of `VERDICT_OUTCOMES`, and both `pass` and the
headline's opening verb come from it through exhaustive maps (`verdictOf` in `@loadpath/study`, browser-safe, re-exported by the server and used by the demo solver).
`holds` ("Holds:", pass true) means every criterion set is met. `fails` ("Fails:", pass false)
means at least one is not. `yields` ("Yields:", pass false) means the trusted safety factor is
below 1, target or not. `belowStandard` ("Holds, below company standard:", pass false) means
it holds its own target but departs from the company standards (above). `unchecked` (pass
null) means nothing could be judged: no criteria, no safety factor, or a part that moves further
than its analysis can follow (`verdict.motion`, contracts `motion.ts`; a pass is only made by
`passingVerdict`, which checks it). `refused` (pass null) means there are no trusted numbers. A failing headline
names every failing criterion, worst first: the one furthest past its limit, measured as
target/SF for strength and displacement/limit for stiffness. Example: "Fails: displacement
4.94 mm against a 3 mm limit, and safety factor 1.36 against a target of 2." The MCP summary and
the report print this headline unchanged.

**Human text and fixes.** Every sentence in a summary (headline, detail, notes, check messages,
singularity regions, `why` and `advice`) is for people: plain words, no JSON, no command ids,
and counts grouped ("26,001 elements"). When a sentence suggests an action that a command can
take, the command goes in a separate `fix` field (`SuggestedFix`, a mutating command as JSON) on
the check, the singularity or the verdict. Only the MCP formatter prints it, as a `Fix:` line. A
server test (`human-text.test.ts`) fails if a summary sentence contains `{` or `(cmd.name)`, or
if a fix does not decode as a command.

**Solver warnings.** CalculiX warnings from a run it otherwise finished (`SolveResult.warnings`;
warnings about skipped input cards fail the solve in the adapter) become the `solver` quality
check. It warns, which makes the badge amber, and its message names each warning in words
("Trusted with caveats: CalculiX warned that …"). The MCP summary marks the peak "TRUSTED WITH
CAVEATS". A clean run's `solver` check passes.

**Snapshot.** `StudySnapshot` and its schema (`StudySnapshotSchema`) live in
`@loadpath/contracts` (`snapshot.ts`); the one builder, `buildSnapshot`, lives in
`@loadpath/study` (browser-safe, so an in-browser session uses it too); the server re-exports it, and every
client decodes it at its boundary (the browser without importing Node code, the MCP bridge
instead of casting).

Process mode: `loadpath serve --port 7878` serves the same session over **WebSocket JSON-RPC 2.0**
on `127.0.0.1` only. The methods are one table, `RPC_METHODS` in `@loadpath/contracts`
(`rpc.ts`), each with a params and a result schema: `execute { command, author }`, `snapshot`,
`subscribe` (then `{ method: "event", params }` notifications, `RpcEventSchema`),
`unsubscribe`, `select { faces, item }`, `selection`, `viewer { cameraTouched }`, `tabs`,
`ownTab { author, script, show }` and `hello`. The server decodes params and encodes
results and events with it; the MCP bridge and the web client encode params and decode results
with the same entries. Closing the socket unsubscribes. There is no other entry point: the
desktop app starts the same server in process, and `bun run dev:server` runs `loadpath serve` with a
link that opens `bun run dev:web`.

**Versions.** The MCP bridge's first call on every connection is `hello`, which answers the app's
Loadpath version, its `RPC_PROTOCOL` and the command of the connector that ships with it (the
app's `Resources/cli/loadpath`). The bridge drives only an app of its own protocol; any other,
and an app older than `hello`, is refused before anything else is sent, with
`AppVersionMismatch` naming both versions and which side to update or which connector to run.
Versions alone never decide, so releases that change no message shape work together.
`RPC_PROTOCOL` is bumped in the change that alters any shape on the wire (the methods' params and
results, the notifications, and the commands and authors `execute` carries);
`packages/contracts/test/rpc-protocol.test.ts` keeps a fingerprint of those shapes for the
current number and fails until both move together. `hello`'s own answer is frozen. A decode
failure after a matching `hello` is a bug (`BridgeError`). `loadpath doctor` makes the same
check in its `server` line. The web app asks `hello` too, once per socket before its first
snapshot, so a server of another protocol (an older build left running) is said as a version
mismatch in plain words. A snapshot whose results alone cannot be read (results another build
kept) opens without them and says to run again (`apps/web/src/protocol/snapshot-decode.ts`); no
message a person sees carries the decoder's key path, which goes to the console.

**Token.** Every server has a bearer token made at launch (`startServer` requires one): requests
without it, or with a wrong one, get 401 with a message saying where agents find it. The desktop
app opens its agent server at every launch and closes it at quit (there is no setting). Being
always on costs no safety: only processes on this computer can reach the port, only one that can
read your token gets in, and web pages are turned away by the Origin check. If the desktop's port
7878 is taken, the app still opens and its title bar says agents can't connect and why; it does
not move to another port, because `--connect 127.0.0.1:7878` and the docs name that one.

**Test copies.** `--test-copy=<port>` runs any build, packaged or from source, beside a person's own
Loadpath: agents reach it on that port, never 7878, and nothing of it is on the screen (no window, no
dialog, no Dock icon, never the focus; `apps/desktop/src/test-copy.ts`), though its page draws and
its buttons can be pressed through Chromium's `--remote-debugging-port`. `--test-copy=<port>,shown`
opens a window behind the others, named "Loadpath test copy" in the system's title bar and in every
dialog. It is one switch, so no launch has its own port without that, and an argument, since a
variable left in a shell would move a person's app silently. It needs `LOADPATH_USER_DATA` and
`LOADPATH_STUDY_DIR`. The packaging scripts start apps only this way (`testCopy` in
`packaging/src/isolated-cli.ts`, held by its test).

Each agent server keeps its token in two places for as long as it runs
(`publishAgentToken`, `agent-token-keeper.ts` in the server), so one missing file never locks
agents out:

- **The file.** `{ port, token, pid }` in `~/.loadpath/agent-token-<port>` for `loadpath serve`
  (`$LOADPATH_HOME`) and `<userData>/agent-token-<port>` for the app (`$LOADPATH_USER_DATA`
  overrides it), mode 0600 in a 0700 folder (an ACL for the user alone on Windows), one file per
  server so two never overwrite each other, written atomically (a private temp file renamed into
  place). A watch on the folder, and a check every 3 seconds for what a watch misses, write it
  again when it is missing or holds another token. It is removed when the server stops, and only
  by the server whose token it holds.
- **The endpoint** (`agent-endpoint.ts`, named by `Os.agentEndpoint`). On macOS and Linux, a Unix
  socket at `<folder>/ipc/<port>.sock` inside an `ipc` folder the server makes mode 0700, owned by
  the user, and refuses to use otherwise. A socket's path must fit in 103 bytes (107 on Linux);
  where the folder's is longer (a home on a network drive), it is `loadpath-<hash of the folder>`
  in the short folder the OS keeps for this user alone (`getconf DARWIN_USER_CACHE_DIR`,
  `/run/user/<uid>`), never /tmp, and none at all if others may enter that. On Windows, the named pipe
  `\\.\pipe\loadpath-<hash of the folder>-<port>`. A client writes `{"port": <port>}` and a newline;
  the server answers with the same `{ port, token, pid }` and closes. A request for another port,
  or no request, gets nothing.

Problems keeping either are logged, never swallowed, and `loadpath serve` prints them. Agents need
only one of the two, so the app's title bar speaks (`AgentServer.problem`) only when both are gone,
in plain words; `loadpath doctor` warns when one is. Reconnect Agents (the app menu,
and the title bar's agent menu) closes every agent connection with WebSocket code 1012 and a
reason that says to call again, then listens on the same port with a new token, written afresh;
the MCP bridge passes that reason on and connects again on the next call.

**Why the endpoint is no weaker than the file.** The file is safe because only the user (and
root or an administrator) can read it. The endpoint has the same reach. A Unix socket can be
connected to only by a process with search permission on every folder above it, and the `ipc`
folder is the user's own with mode 0700; the socket itself is 0600. Node exposes no peer
credentials (`SO_PEERCRED`, `getpeereid`), so the folder is the check, as the file's folder and
mode are for the file. On Windows, Node creates the pipe with the default security descriptor,
which gives write access only to the creating user, SYSTEM and Administrators; others may open
it for reading only (Microsoft's CreateNamedPipe documentation). Because the server answers only
after the client writes a request, a read-only client gets nothing. The token is the same
per-launch secret, the server still listens on loopback only, and Origin checks still turn away
web pages; a browser cannot open a Unix socket or a pipe at all. A process that takes the
endpoint's name first could hand a client a wrong token, which the server then refuses; it
learns nothing, because the client sends no secret.

`loadpath mcp` looks up the token for the port it connects to at every connection attempt (the
app makes a new one each launch and on Reconnect Agents): the newest file first, then each
endpoint (`findAgentToken`). Given no address, it drives the newest server whose token file is
live, else port 7878. `--token` or `LOADPATH_TOKEN` override both. When neither has a token,
`lookUpToken` (`apps/cli/src/agent-port.ts`) asks `GET /health` without one and names the
listener (`Os.listeningProcess`: lsof, or netstat and tasklist): a Loadpath that refuses
(`AgentTokenMissing`, fix: Reconnect Agents), a Loadpath build from before tokens that answers
(`AgentTokenMissing`, fix: open the current build), another program (`AgentTokenMissing`), or
nothing (`AppNotRunning`). `loadpath doctor` runs the same lookup for `--port` (default 7878) as
its `agent-port` check. The web app in Electron gets the renderer server's own token through the
bootstrap IPC. An installed app loads only its own pages into the window (`--dev` and
`LOADPATH_WEB_URL` count from source only), since whatever page is there gets that token. In a
browser it is `?token=` in the link `loadpath serve --web` prints, which only a source checkout
offers. Blobs and pictures are asked for with the token in the URL, so they are never cached
(`no-store`): a disk cache keeps URLs.

In auto mode (neither `--connect` nor `--headless`), when no app answers, `loadpath mcp` opens the
installed app rather than quietly working headless (`apps/cli/src/app-launch.ts`): on macOS,
`open -g -a` with the app this connector ships in, else `~/Applications/Loadpath.app`, else
`/Applications/Loadpath.app`, so it stays in the background. It then tries again every 250 ms,
reading the token file afresh, for up to 20 s; an app of another protocol counts as an answer and
every tool says how to match. It works headless only in CI (`$CI` set), with no app to open (none
installed, or not macOS), when `open` fails, when the app does not answer in time, or when something
holds the port and lets no agent in. Tests pass a fake launcher.

**Never silently headless.** A headless session carries its reason (`Headless` in
`packages/text/src/headless.ts`: CI, `--headless` or `LOADPATH_HEADLESS`, no app, no answer, the
command itself), and both surfaces say it in the same words: the MCP instructions and the first reply
(an `app` field on a JSON reply), which ask the agent to tell the user, and every CLI document and
text (`ranIn`). `LOADPATH_HEADLESS=1` is `--headless` for everything a script starts; the test
setup sets it, so no test can find or open the app installed on the computer.

**An app that opens later** (`packages/mcp/src/app-watch.ts`). A session that is headless only because
no app answered looks for one, opening none, at the start of each call. It moves there while its study
holds nothing, into a tab of its own (`ownTab`), lists the app's tools (`tools/list_changed`) and says
so. With a study in hand it never moves by itself: the reply says once to save the study and open that
file with study_open, and that call moves. Calls enter one at a time and the session moves only when
none is running, so two calls never land in two studies.

**Commands that solve use the app** (`apps/cli/src/place.ts`). `PLACES` says for each CLI command where
its study runs, and a command missing from it does not compile (`apps/cli/test/places.test.ts` also
holds every session to that one file):

| Command                                                  | Runs                  | Why                                                                                   |
| -------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------- |
| `run`, `sweep`, `converge`, `render`, `report`, `export` | in the app            | each solves, so there is a part, progress and a verdict to see                        |
| `check`                                                  | always in its process | it solves nothing and changes nothing: a tab would come and go for a list of problems |
| `report-issue`                                           | always in its process | it repeats a problem apart from an app that may be part of it                         |

They choose as `loadpath mcp` does (`appOrHeadless`), opening the installed app when none runs, except
that CI never looks for one. An app of another protocol fails the command with how to match, and an app
that pauses agents fails it with `AgentsPaused`. Their author is a script (name from `--author`, else
"command line"; [Who is acting](#who-is-acting)), so in the app the folder limits and pausing hold. An agent client without a Loadpath connection gets one line a day naming
`loadpath mcp setup <client>` (`agent-hint.ts`).

**Tests never touch the real folders.** The root `vitest.config.ts` points `LOADPATH_HOME` and
`LOADPATH_USER_DATA` at a temp folder for every worker and every process a test starts, and its
global setup compares the real folders before and after the run (`test/user-folders.ts`): a
token file or socket a test left there, or a running server's token file removed or written
over, fails the run.
Each WebSocket is one `session.connect()` client: the distinct agents and scripts that sent commands
on open sockets are `snapshot.agents.connected`. `startServer({ onClientsChanged })` reports the
number of open sockets. `OPTIONS` preflights from allowed origins get 204 with CORS headers
without the token (browsers never send Authorization on a preflight).
HTTP on the same port: `GET /health` → `{ ok: true }`; binary payloads (tessellation, result
fields) at `GET /blob/:id` (octet-stream) with `GET /blob/:id/meta` →
`{ id, dtype, length, itemSize, bytes, contentType }`.
The desktop app starts this server; the web app connects to it; `loadpath mcp --connect` connects
to it so the user watches the agent work.

### Study tabs

The desktop app and `loadpath serve` hold a `Workspace` (`packages/session-core/src/workspace.ts`):
an ordered list of study tabs, each its own `Session`, behind one server and one agent port.
`createWorkspace` (`apps/server/src/session.ts`) makes every tab in the same process, so all tabs
share the solver core pool (`solverCores`, `packages/solver-calculix/src/cores.ts`) and the mesh
memory pool (`meshMemory`, `packages/mesher-gmsh/src/memory.ts`, 0.75 of physical memory, each
mesh reserving its estimate): many tabs never oversubscribe the machine, they wait. The model
follows VS Code's editor groups (`docs/exemplars/vscode-tabs.md`).

- Commands `tab.list`, `tab.open { path? }`, `tab.switch { tab }`, `tab.close { tab, discard? }`,
  `tab.reopen` and `tab.move { tab, to }` (access `control`, typed `TabId` `tab-N`) all answer the
  `TabsView`: the tabs before the shown one, the shown one, those after, and `canReopen`. There is
  always exactly one shown tab; closing the last opens a fresh one.
- Each tab says what it `holds`: "nothing" (never saved, unchanged, idle: the app shows the projects
  there), a "study" or a "script"'s study. The app reads that, never guesses it from the file.
- `tab.open` with a path already open shows that tab; a STEP path imports into a new tab, any
  other opens a study file; a failed open removes the new tab again. A new tab opens right of the
  shown one; closing the shown tab shows the most recently used one.
- `tab.close` refuses `TabUnsaved` (unsaved changes) and `Busy` (a run going) unless `discard`;
  a closed tab's study is parked in a temp file and `tab.reopen` brings back the last of up to 20
  at its old place, unsaved changes included.
- A tab leaves the workspace only through `retire` (closed, dropped as the lobby's blank tab, or a
  failed open), which ends its session: it stops watching its part and the standards file, its
  job stops, autosave writes a last change only if the file is still there, and its scope closes
  (`apps/server/src/session.ts` gives each tab one). A session is `live`, `ending` or `ended`
  (`Session.life`); once not live it refuses every command with `SessionEnded`.
- The app leaves a study when another is shown: what it follows there (the run, an agent's activity
  and batch, their timers) is one record made new by `freshFollowing`, with the timers ended
  (`apps/web/src/state/session-store.ts`), and `useUi.leaveStudy` lets go of what was picked. An
  import names its tab, so "Opening the part" shows only there.
- Probes, the section plane, the comparison and a closed proposal are the tab's (`TabFields` in
  `ui-store.ts`): put away when its study is left and back with it (`state/tab-shown.ts`), without
  the probes when it ran meanwhile, the section too when its part was replaced, and the comparison
  when no earlier run is left. Closing the tab forgets them. The plot, units and theme are the
  app's. A new field of the UI store goes in `AppFields`, `TabFields` or `StudyFields`: there is
  nowhere else to add one.
- Tab and project commands that change the tabs run one at a time, in the order they came, so a
  tab closed twice at once closes once and the second close answers `TabNotFound`.
- Routing: a connection that sent `viewer` (the app) follows the shown tab. Any other connection
  (an agent) follows the shown tab until it opens, switches or reopens a tab itself, and then
  stays on that tab, so a person switching tabs never redirects an agent's work. The `tabs` RPC
  method reads the tabs and a `tabs` notification follows every change. Blob ids carry their
  store, so one `/blob/:id` route serves every tab.
- A tab of a connection's own (RPC `ownTab`): opened at the end of the row, behind the shown tab, which
  stays shown and untouched (except in an app opened for the command, whose empty tab gives way). The
  connection's commands go there only; when a person closes it they are refused with `TabNotFound`, and
  never fall to the shown tab. For an agent it is an ordinary tab.
- A script tab is an own tab that belongs to a file, the script of `loadpath run` or the study of
  another command, and is named after it. Its session works in the file's folder (relative paths, and
  what it may write, with the folder of `--out`) and is a fresh one each run. The same file takes its
  tab again, in place. The last three script tabs stay, enough to compare a few variants; the oldest
  goes when a fourth opens, but never the shown one or one still running. What a script tab holds,
  running the script makes again: it is not autosaved, listed as a project, kept across an update or
  asked about when closing. The first change by anyone else makes it theirs, an ordinary project tab
  no script takes. A script cannot send `tab.*`, `project.*` or `app.*` (`NoTabs`). After a lost
  connection a script's commands fail; an agent's connection gets a new tab.
- `agents.pause` pauses every tab, new ones included. A session made alone (`createSession`, the
  CLI's one-shot commands, the in-browser demo) refuses tab commands with `NoTabs`.
- Recovery copies of tabs open beside each other are siblings: none is offered as an earlier
  launch's. The desktop asks about every tab with unsaved changes before quitting.
- A study opened (with a path, a sample, `project.open` or `project.create`) from a tab that holds
  nothing (no file, no part, unchanged, idle) takes that tab's place instead of opening beside it.

### Projects

With `projects` in `SessionOptions` (the desktop app always; `loadpath serve --projects`) every
study is a project in the projects folder, the session's `workDir` (`~/Documents/Loadpath` when
packaged, File › Projects Folder to change it from the next launch, `LOADPATH_STUDY_DIR` over
both; an unpackaged app uses the git-ignored `.loadpath-dev/Projects`).

- Autosave (`packages/session-core/src/autosave.ts`): after every command that changes the study,
  before its reply, the study is written atomically (temp file, then rename) to its file. A study
  with a part and no file gets one in the projects folder (`<Name>.loadpath.json`, the name from
  the part's file, made free with " 2", " 3"), its part copied in beside it. So a crash loses
  nothing that was answered (`apps/cli/test/projects-crash.test.ts` kills the server), undo is
  saved like any change, and "unsaved" is left only to a study with no part yet or one whose file
  the author may not write. Writes skip while an open or import runs; a run writes its own kept
  results.
- The library (`packages/session-core/src/projects/library.ts`) lists the study files of the
  folder and those opened from elsewhere (kept where they are, remembered in
  `.loadpath/elsewhere.json`). The study files are the truth: `.loadpath/index.json` caches each
  row by file size and time and is rebuilt from the files when gone or broken. Each row has the
  name, when it changed, the last verdict read from the kept results (`verdict.ts`: "current"
  while the run's setup is the study's, else "stale"; never solved for), and a picture key, or it
  is `missing` (gone) or `damaged` (unreadable, with the reason).
- Pictures (`thumbnails.ts`, `picture.ts`): drawn in the background one at a time by the headless
  renderer, the von Mises plot when the results are current, else the part, in both themes, and
  named by what they show (`.loadpath/thumbs/<path hash>-<stamp>-<theme>.png`), so one is drawn
  once per change. The server serves them at `GET /thumb/:file` behind the token.
- Commands (access `control`, answered by the workspace, `projects/commands.ts`):
  `project.list { query? }` → `ProjectsView`; `project.open { path }` → `TabsView`;
  `project.create { step | sample, name? }`, `project.rename { path, name }` and
  `project.duplicate { path, name? }` → `ProjectMade`; `project.delete { path }` → `ProjectsView`,
  a person's only, moving the study and everything beside it (results, toolchain, review notes,
  its own part) to the Trash (Electron's `shell.trashItem` in the app, the user's Trash folder for
  `loadpath serve`), never deleting. Rename moves those files together and keeps the file's
  history; an open project's tab follows. A project whose tab runs a job refuses rename and delete
  with `Busy`. Names are checked by `ProjectNameSchema` (1–120 characters, no `/ \ :`, no leading
  dot), in any script.
- The web app's lobby (`apps/web/src/components/lobby/`) is the page of a tab that holds nothing:
  it lists `project.list` and sends the same commands from its cards.

### The app's window

The desktop app has one window at a time, and `createAppWindow` (`apps/desktop/src/app-window.ts`)
makes each one: the first, and those the Dock opens after a close. So each asks about unsaved
changes, hides instead of closing during a solve, and saves its place. Main asks it for the
`current()` window and never keeps one.

### The app's update

The desktop app updates itself from GitHub releases (`apps/desktop/src/updates/`, electron-updater
and Squirrel.Mac; the feed is chosen per build in `packaging/src/update-feed.ts`). It checks 10 s
after the page loads and every 4 hours. A newer version shows as one button in the title bar
(`apps/web/src/components/update/UpdatePill.tsx`, words from `lib/update-pill.ts`): nothing while
up to date, "Update available", "Downloading 42%", "Restart to update", or "Update failed" after a
failed download (a failed check stays quiet and is retried). Its popover has the version, the
release notes and the actions: Install (downloads, differential from the blockmaps), Restart, Skip
this version (kept in the preferences; a newer version is offered), Later (closes the popover; the
button stays), Retry. A downloaded
update also installs at the next quit. Installing quits the app; if it is still running 30 s
after Restart (Squirrel refused the update, or a build that cannot install), the state becomes a
failed install (`stage: "install"`) and the button says so, with Retry: it never spins on
"Restarting" for good. The state is one union, `UpdatePhase` in
`@loadpath/contracts`, changed only by `stepUpdate`; main pushes it to the window (`updateChanged`).
Run from source with `LOADPATH_FAKE_UPDATE=0.9.0` (or `0.9.0,fail`, `0.9.0,offline`; the running
version itself is an up-to-date check) to try it against a stand-in feed (`updates/fake.ts`); an
installed app ignores it.

Check for Updates checks at once (`Updates.check`, answering a `CheckAnswer`): in the macOS app
menu under About Loadpath (File on Windows and Linux), the ⌘K palette, and Settings' row
"Loadpath 0.1.10 · Check for updates". The answer shows where the person asked: in the row; in a
notice from the palette; from the menu, in a native alert (`updates/check-dialog.ts`), since the
menu works with no window open, unless the focused window shows Settings (`updateCheckHere`), which
then answers in its row. A press while a check runs, the schedule's included, joins it. A version
found goes through the title bar's own flow (Install, Restart); a failed check says "Couldn't
reach the update server. Check your connection and try again." and logs the detail. Builds that do
not update themselves (Windows, Linux, unsigned) look up GitHub's latest release instead
(`updates/latest.ts`) and offer one action, Download from GitHub, which opens that release's page.

- Restart goes the way quitting goes: a run or sweep in any tab refuses it, unsaved tabs are asked
  about one by one, then the open tabs' files are written to `<userData>/restart-tabs.json`, which
  the new version reads once and reopens. Each study opens with its kept results (see Study file),
  so the verdict and plots come back with no new solve.
- `app.update { restart? }` (access `control`) answers the `UpdateView` from the `AppHost` the
  desktop lends its workspace; elsewhere it is `NoUpdate`. An agent's `restart: true` only asks:
  the button names the agent and the person chooses when. An agent reads what Check for Updates
  would find (the running version and whether a newer one is on offer) but starts no check.
  Install, Skip, Later and Retry have no agent command: they are the person's choices about their
  own copy of the app
  (`apps/web/test/agent-parity.test.ts`). `GET /health` carries the view, so
  `loadpath doctor` reports an update that is ready.
- Only a signed macOS release carries a feed; Squirrel.Mac installs an update only when it is
  signed by the same Developer ID as the running app. Every other build says why it does not update.

## Clients

**No built-in agent harness.** Users bring their own agent (Claude Code, Codex, Cursor, …) and
connect it through `loadpath mcp` (headless or `--connect` to the running app) or drive the CLI.
The apps ship no chat panel, model SDK or API keys; in-app agent features only show and control
an external agent (activity, cursor, author badges, pause, undo).

- `apps/web`: the UI (React 19, TanStack Router, Zustand, Tailwind v4, Base UI, React Three Fiber).
- `apps/desktop`: Electron shell that starts the server and loads the web UI. Its main/preload IPC is
  one typed table, `DESKTOP_IPC` in `@loadpath/contracts/desktop`. At every launch it serves the
  session to agents on 127.0.0.1:7878 behind a per-launch token (the bootstrap tells the page
  whether that worked), and its "Pause Agents" menu sends `agents.pause`. Connect your agent
  lists the agents in `AGENT_CLIENTS` (Claude Desktop, Claude Code, Cursor, Codex, Gemini CLI),
  each found by its config folder or app, and Connect or Disconnect writes the agent's own config
  over IPC (`agentClientsGet`, `agentClientConnect`, `agentClientDisconnect`;
  `apps/desktop/src/agent-connections.ts`) with `loadpath mcp setup`'s planner
  (`apps/cli/src/mcp-clients.ts`, `mcp-config-write.ts`): only the "loadpath" entry changes, the
  file must still be what was read, the new text must parse and keep every other key and server,
  and the file is copied to `<file>.loadpath-backup` first. Connect names the app's bundled
  connector (`Resources/cli/loadpath mcp`). At launch an installed app repairs Loadpath entries
  whose connector is gone or is another copy of the app, and the page says so in a toast and in
  the dialog. `loadpath mcp setup <client> [--remove]` does the same from a terminal.
  Settings (the palette's "Settings", or the Targets panel's standards line) shows the company
  standards file in force: Open file (`standardsOpen`), Show in Finder (`standardsReveal`; both
  .json and .jsonc only) and Choose…
  (`standardsChoose`, kept as the `standardsFile` preference and passed to every session at
  launch; the page then sends `standards.use`).
- `apps/cli`: `loadpath run script.json`, `loadpath check`, `loadpath serve`, `loadpath mcp [--connect]`.
  Commands that solve work in the app when there is one ("Commands that solve use the app", above). Exit code ≠ 0 when a script fails or a `--assert "sf>=2"` fails (scenario 4).
  Agents are its main users, so a command whose stdout is not a terminal prints one JSON
  document (`--human` forces text, `--json` forces JSON, both together is a `Usage` error);
  `serve` and `mcp` print no document and keep stdout for the protocol. A failure is
  `{ok: false, error}` with the closed error reply, and every error in text mode ends with
  `Fix:` and `Retry:` lines. Assertions and sweep rows read `ResultMetrics` (`metricsOf`), so
  an unconverged peak stress fails `vm<X` in both.
- `packages/mcp`: MCP tools (PRD list) over `session.execute`, built with `@modelcontextprotocol/sdk`.
  Tool input schemas generated from contracts. `results.render` returns an MCP image content block.
  Agent-authored commands get `author.kind = "agent"` and the client name. Bridged to the app,
  every reply ends with one line naming the user's selection (`Selected in the app: hole1; item
Force-1 (load-2).`, or `nothing`), or a `selection` field on a `format: "json"` reply, so an
  agent can resolve "this hole"; headless replies have none. Before it, when the person changed
  the study since the agent's last call, one line lists those changes in the history's own words
  (`Since your last command, the user changed: updated the force on the top of the wall: 500 N →
200 N; removed fixed support on the left hole in the base.`), at most three then a count, or a
  `userChanges` field on a JSON reply (`user-changes.ts`). Agents' changes are never listed.

## Layout

```text
apps/desktop apps/web apps/server apps/cli
packages/contracts       command + result schemas, units, selectors, errors
packages/study           study model, apply/undo, derived features, selector resolution, checks, file format
packages/session-core    the session (handlers, jobs, history, agents) over host services; browser-safe
packages/viewport        three.js scene pieces (contours, legend, picking) + headless rasteriser
packages/mesher-gmsh     Gmsh adapter (+ python helpers)
packages/solver-calculix CalculiX adapter + .frd/.dat readers
packages/mcp             MCP tools
benchmarks/              verification suite: cases with cited references, frozen values per platform (frozen.json, bench:bless), REPORT.md made from report.json (benchmarks/README.md)
evals/                   agent task suite
examples/                sample STEP parts + study files
```

### Package layers

The workspace packages import one way, down. From the bottom:

| Layer | Packages                                  | What they are                                                        |
| ----- | ----------------------------------------- | -------------------------------------------------------------------- |
| 0     | `contracts`, `temp`, `brand`              | the shared vocabulary, temp folders, the brand marks; import nothing |
| 1     | `packaging`                               | paths, processes and the bundled tools' licences (`src/os.ts`)       |
| 2     | `tools`, `text`, `viewport`               | the tool lookup, words and pictures over contracts                   |
| 3     | `study`, `mesher-gmsh`, `solver-calculix` | the study model and the two adapters                                 |
| 4     | `report`                                  | the report over a study                                              |
| 5     | `session-core`                            | the session over host services                                       |
| 6     | `server`                                  | the core service                                                     |
| 7     | `mcp`, `web`                              | the agent tools and the UI                                           |
| 8     | `cli`                                     | the command line, which serves MCP                                   |
| 9     | `desktop`                                 | the Electron app, which bundles the CLI and the server               |
| 10    | `benchmarks`, `evals`                     | the suites that drive the whole stack                                |

A package's `src/` imports only lower layers, and lists them under `dependencies`; its tests and
scripts may also import a package in its own layer, from `devDependencies` (the solver's tests
mesh with the mesher). A test may borrow another package's fixtures by path under the same rules.
`packaging` sits low because `tools` re-exports its platform helpers; its installer scripts drive
the built app as a process, never by import. Two recorded exceptions: the desktop lists its
workspace packages under `devDependencies` because its build bundles them, and
`apps/server/src/version.ts` reads the version from `apps/desktop/package.json`, the one place a
release bumps it. `test/package-layers.test.ts` holds this table and fails on an import up a
layer, beside one in production, by path from production, or not declared, and on a new package
with no layer.
