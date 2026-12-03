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
- Before calling work done: `pnpm fmt`, `pnpm lint`, `pnpm typecheck`, `pnpm test` from the root
  must pass for your packages.
- Add deps with `pnpm --filter <pkg> add <dep>`. If pnpm reports a lockfile conflict because
  another agent is installing, wait a few seconds and retry.
- Package names: `@loadpath/<dir>`. Each package has `build` (tsc or vite), `typecheck`, `test`.
  Internal packages may export TS source directly (`"exports": {".": "./src/index.ts"}`) to
  avoid build ordering; apps bundle them.

## Native tools

Installed project-locally in `.tools/env` (micromamba, conda-forge). Never assume they are on PATH.
Resolve with this order: env var, then `<repo>/.tools/env/bin/<name>`, then PATH. For `ccx`,
`<repo>/.tools/ccx-pastix/bin/ccx` comes before `.tools/env/bin/ccx` when it exists.

| Tool                                            | Env var                 | Default path                  |
| ----------------------------------------------- | ----------------------- | ----------------------------- |
| CalculiX 2.24 with PaStiX (optional, preferred) | `LOADPATH_CCX`          | `.tools/ccx-pastix/bin/ccx`   |
| CalculiX 2.24 (conda-forge)                     | `LOADPATH_CCX`          | `.tools/env/bin/ccx`          |
| Python 3.12 with `gmsh` 4.15 module             | `LOADPATH_PYTHON`       | `.tools/env/bin/python`       |
| gmsh CLI                                        | `LOADPATH_GMSH`         | `.tools/env/bin/gmsh`         |
| Mesher Python helpers (folder)                  | `LOADPATH_GMSH_HELPERS` | `packages/mesher-gmsh/python` |

The conda-forge `ccx` links only SPOOLES and the iterative solvers, which are too slow for the
PRD's 200k-element target. `scripts/setup-tools.sh --with-pastix` (or
`scripts/build-ccx-pastix.sh` alone) builds CalculiX 2.24 from the dhondt.de source with Inria's
PaStiX 6.4.0 (multithreaded direct solver, mixed precision with iterative refinement) into
`.tools/ccx-pastix`; its libraries (Scotch, hwloc, OpenBLAS, ARPACK, SPOOLES) come from
conda-forge and stay inside that folder. The same binary keeps SPOOLES and the iterative solvers.
One patch is applied to CalculiX's PaStiX binding (`scripts/patches/ccx-2.24-pastix-ldlt.patch`):
symmetric stiffness matrices are factored as LDL^T from their lower triangle instead of LU on the
expanded matrix, which halves PaStiX's memory and factor time (`CCX_PASTIX_LU=1` restores LU).
Which solvers a `ccx` binary has is found by running it (`scripts/ccx-solver-probe.sh`), never by
parsing its version string: an unlinked solver makes ccx print `*ERROR ... library is not linked`.

`LOADPATH_GMSH_HELPERS` lets a packaged app (Electron with asar) point the mesher at helper
scripts unpacked outside the archive; `createSession({ tools: { gmshHelpers } })` sets it.

Installers ship the tools as a trimmed conda prefix in `<resources>/tools` (`bin/ccx`,
`bin/python`, `bin/gmsh`; on Windows `Library/bin/ccx.exe`, `python.exe`,
`Library/bin/gmsh.exe`) with the helpers in `tools/mesher-gmsh/python`, outside `app.asar`. The
desktop resolves them in `apps/desktop/src/tools.ts` (env var first, then that prefix; from the
repo the prefix is `.tools/env`). `packaging/` builds the prefix from per-platform lock files in
`packaging/env/locks/`: it keeps only the native closure of the tools, makes every binary
relocatable, and writes `tools/manifest.json` (versions, sizes, sha256 of every file).
`node packaging/src/verify.ts --solve` proves a bundle with an empty environment. See
[exemplars/freecad-bundle.md](exemplars/freecad-bundle.md).

They are GPL: run them as separate processes only, never link them. A missing tool is a
`ToolMissing` error whose `fix` names the install command (`scripts/setup-tools.sh`).

## Units

Internal unit system is **mm, N, MPa, tonne/mm³, s** (consistent; CalculiX is unitless).
Strings like `"500 N"`, `"2 mm"`, `"50 psi"`, `"9.81 m/s^2"`, `"2.7 g/cm^3"`, `"69 GPa"`, `"5 kg"`
(as a mass under gravity → force, only where the command allows mass) are parsed by
`@loadpath/contracts` `units` into branded internal values. A bare number is rejected with a fix
("write 500 N"). Wrong dimension (`"5 mm"` for a force) is rejected naming the expected dimension.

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
faces, otherwise `fN`.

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

A selector resolves to a non-empty `FaceId[]` or fails with an error listing the closest
matches. Named sets store their resolved faces **and** each face's fingerprint so that after a
geometry change (SolidCraft edit, re-import) they re-match: by SolidCraft feature name when
known, then by fingerprint similarity, and ask (status `needs-confirmation`) when the best match
is ambiguous (PRD risk table).

## Commands (M5, principle 4)

Every change is a JSON command. UI, CLI scripts, MCP and the desktop app send the same objects.
Schemas live in `@loadpath/contracts` and are the single source; the MCP tool schemas and the
command reference doc are generated from them.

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
{ "cmd": "mesh.set", "size": "auto" }                 // auto | coarse | medium | fine | "<n> mm"
{ "cmd": "mesh.refine", "target": "hole1", "size": "0.5 mm" }
{ "cmd": "study.set", "targetSafetyFactor": 2, "maxDisplacement": "0.5 mm", "name": "Bracket static" }
{ "cmd": "study.set", "maxDisplacement": null }       // null clears a criterion; an absent key keeps it
{ "cmd": "item.update", "id": "load-2", "patch": { "value": "750 N" } }
{ "cmd": "item.remove", "id": "load-2" }
{ "cmd": "item.suppress", "id": "load-2", "suppressed": true }
```

`study.new` clears named sets, material, supports, loads, refinements, mesh settings, criteria
and the name in one undoable history entry. Geometry, history (the audit trail) and the item id
counters stay, so ids are never reused within a study. To change parts, follow it with
`geometry.import`.

Read/run commands (no state change, not in undo history): `geometry.query`, `study.check`,
`study.run`, `results.summary`, `results.probe`, `results.render`, `study.sweep`,
`report.export`, `study.save`, `study.open`, `history.undo`, `history.redo`, `agents.pause`.

`history.undo` / `history.redo` take `steps?: n` or `to?: "h-4"` (through that entry,
inclusive; not both) and move as one step: one `study.changed` event, all or nothing (asking
for more than can move is `NothingToUndo`/`NothingToRedo` and changes nothing). The value lists
every entry moved (`entries`, in the order reverted or replayed). Changes made before the study
was opened cannot be undone.

`agents.pause { paused }` is a session control command (not in history, answers during a job):
only a human author may send it. While paused, every command from an author of kind `"agent"`
fails with `AgentsPaused`, whose fix tells the agent to stop and ask the user; people keep
working. Pausing emits `agents.paused { paused, by }`; the value and `snapshot.agents` are
`{ paused, connected: [{ name, since }] }`.

Every applied mutating command is stored in history with
`{ id, cmd, author: { kind: "human" | "agent", name: string }, at: ISO8601, sentence }`. Items
created by a command carry the same `author` (`createdBy`), and so do the material and each named
set, so reports and the study tree can show who set up what (M17, guardrail). In study files
the material's and sets' authors are not stored separately: they come from the history.

`sentence` is written when the change is applied (`describeChange` in `@loadpath/study`), so it
can name what was replaced: "Updated Force-1: 500 N → 750 N" (old → new for every patched
field), "Cleared max displacement (was 0.5 mm)", "Added Fixed-1: fixed support on hole1, hole2".
Items are called by their label (`itemLabel`: the author's name, else "Fixed-1", "Force-2",
"Mesh Control-1", also `items[].label` in the snapshot). Sentences never contain face ids: a
face picked without a name is described by `@loadpath/study` place words ("the top of the
base"); a test asserts no history sentence matches `/\bf\d+\b/`. Entries in older files get a
sentence from the command alone on load.

Result of executing any command: `{ ok: true, value, events } | { ok: false, error: LoadpathError }`,
where `LoadpathError = { code: LoadpathErrorCode, message, fix, details? }`.

Every command's `value` has a published schema, `COMMAND_VALUE_SCHEMAS[cmd]` in
`@loadpath/contracts` (`values.ts`): `Applied` for mutating commands (`Imported` for
`geometry.import`), `GeometryQueryResult`, `Problem[]`, `ResultSummary` (`study.run`,
`results.summary`), `ProbeResult`, `RenderResult`, `SweepResult`, `ReportResult`, `Saved`,
`Opened`, `HistoryMove`. The session's dispatch is typed against them (`CommandValue<K>`), so the
server cannot answer with a shape the schema does not describe, and clients decode with
`decodeCommandValue(cmd, value)` (unknown fields ignored; a mismatch is `UnexpectedResult`).
No client keeps a private copy of a result shape.

`geometry.query` takes a `target` selector or, as shorthand, a top-level `query`:
`{ "cmd": "geometry.query", "query": { "kind": "hole" } }` means `target: { query: { kind: "hole" } }`.
Giving both is an `InvalidCommand`. Every command's catalog entry (`COMMAND_CATALOG`) carries
examples of its common uses (name, query and near-point lookups for selectors); a test checks
that they all decode.

### Error codes

`LoadpathErrorCode` is a closed union (`LOADPATH_ERROR_CODES` in `@loadpath/contracts`), so a
misspelt code does not compile and clients can switch on it exhaustively. Adapter codes
(`MesherError`, `SolverError`) pass through unchanged and must be members, and so do the codes
the MCP layer raises itself: `@loadpath/mcp` has no error union of its own. A contracts test
checks that this table and the union list the same codes.

| Group       | Codes                                                                                                                                                                                                                                                                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Input       | `InvalidCommand`, `UnknownCommand`, `InvalidAuthor`, `QuantityInvalid`, `QuantityOutOfRange`, `UnitMissing`, `UnitUnknown`, `UnitWrongDimension`, `SelectorInvalid`, `SelectorUnresolved`, `DirectionInvalid`                                                                                                                                |
| Study state | `NoGeometry`, `ItemNotFound`, `SelectionNotFound`, `SelectionInUse`, `TargetNotCylindrical`, `NothingToUndo`, `NothingToRedo`, `StudyFileInvalid`, `NoStudyPath`, `FileNotFound`, `Busy`, `CheckFailed`, `SweepTooLarge`, `SolidCraftUnavailable`, `MeshFaceMissing`, `SlidingNeedsPlane`, `AgentsPaused`, `NothingToCancel`, `RunCancelled` |
| Results     | `NoResults`, `ResultsStale`, `NoSafetyFactor`, `RenderFailed`, `ReportFailed`, `UnsupportedFormat`, `WriteFailed`                                                                                                                                                                                                                            |
| Mesher      | `ToolMissing`, `GeometryImportFailed`, `NoSolid`, `TessellationFailed`, `MeshingFailed`, `UnknownFace`, `BadRequest`, `HelperCrashed`, `ImportTimeout`, `MeshTimeout`, `ProtocolError`, `MesherOutputInvalid`                                                                                                                                |
| Solver      | `RigidBodyMotion`, `SolverFailed`, `SolverTimeout`, `ResultsUnreadable`                                                                                                                                                                                                                                                                      |
| MCP         | `InvalidArguments`, `NotASetupCommand`, `UnknownTool`, `UnexpectedResult`, `AppNotRunning`, `AppDisconnected`, `BridgeError`, `InternalError`                                                                                                                                                                                                |

Every error that leaves Loadpath also carries `retry`, the code's disposition from the
exhaustive `ERROR_RETRY` map (a new code without one does not compile): `"safe"` means send the
same request again (`Busy`, `WriteFailed`, `RenderFailed`, `AppDisconnected`, `BridgeError`),
`"after-fix"` means only after acting on `fix` (bad input, `BadRequest`, `MeshingFailed`,
`RigidBodyMotion`, ...), `"never"` means retrying cannot help: ask the user (`AgentsPaused`,
`InvalidCommand`, `UnknownCommand`, `ToolMissing`, `InternalError`, ...). Inside the server an
error is a plain `LoadpathError`; the wire type `LoadpathErrorReply` (and so
`LoadpathErrorSchema`, `CommandResult`, `run.failed` and failed sweep rows) requires `retry`, so
an error that skipped `errorReply` does not compile. WebSocket replies carry it as
`error.retry`, MCP error text ends with a `Retry:` line, and CLI `--json` errors carry
`error.retry` (usage errors are `"after-fix"`).

`report.export` fails with `RenderFailed` (an image could not be drawn), `ReportFailed` (the
builder threw), `WriteFailed` (the file could not be written) or `UnsupportedFormat` (only
`html`). There are no "unavailable" codes: the renderer and report builder are ordinary typed
dependencies of the server.

## Study file (M15)

`<name>.loadpath.json`: pretty-printed JSON, 2-space indent, keys in a fixed order, arrays in
creation order, no timestamps except in `history`, so diffs are readable. Holds: format version,
geometry source (path relative to the study file + sha256), named selections (with fingerprints), material,
supports, loads, mesh settings, study settings, items' `createdBy`, and the command history.
`study.open` replays nothing; it loads the state and re-resolves selections against the current
geometry (reporting any re-match). The geometry path is written relative to the study file and
resolved against the study file's folder on open, so a study folder can be moved or shared; an
absolute path in a hand-written file is accepted as is.

## Pre-solve checks (M3)

`study.check` returns `Problem[]` = `{ code, severity: "error" | "warning", message, fix, items?: ItemId[], faces?: FaceId[] }`.
At least: `NoGeometry`, `NoMaterial`, `NoSupports`, `NoLoads`, `UnderConstrained` (rigid body
modes not removed: e.g. only sliding supports, or only one pinned axis; detect from support
kinematics), `FreeBody` (a body with no support path), `SelectorUnresolved`,
`SuspiciousMagnitude` (e.g. pressure > 1000 MPa or force implying stress > 100× yield on the
loaded area: probably a unit mistake), `LoadOnSupportedFace`, and `SlidingNeedsPlane` /
`TargetNotCylindrical` (a sliding support needs flat faces; a pinned support or bearing load needs
cylindrical ones; `supportGeometry` in study decides, and `support.add` fails with the same codes). `study.run` refuses to solve while
any `error` problem exists (principle 1).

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
- `auto` size: global size = bbox diagonal / 40, clamped so small features get ≥ 2 elements across.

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
- The ccx log decides success, not the exit code (`src/log.ts`): a card or parameter ccx skipped
  is `SolverFailed` (ccx exits 0 and solves a different model), a nonpositive Jacobian names the
  element and where it is, and every other warning of a good run is returned in
  `SolveResult.warnings` for the quality block. A .frd or .dat with missing or NaN values is
  `ResultsUnreadable`, never zeros. See `docs/exemplars/freecad-fem.md`.
- `SolveResult`: `displacement: Float64Array (3/node)`, `stress: Float64Array (6/node: xx yy zz xy yz zx)`,
  derived `vonMises`, `principal (3/node)`, `reactions: { support index → Vec3 total }`,
  `appliedTotal: Vec3`, `nodalReactions` and `nodalLoads` (node index → Vec3, for moment
  balance), `warnings` (ccx warnings of a good run), solver log tail, wall time.
- A singular stiffness matrix (unsupported body) is reported as `SolverError{ code: "RigidBodyMotion" }`
  with a fix, never as numbers.

## Results and quality (M4, M11, M13, principle 1–2)

`results.summary` returns `ResultSummary`. The quality block is part of the type, not optional;
there is no API that returns numbers without it.

```ts
interface ResultSummary {
  status: "ok" | "warning" | "refused"
  verdict: {
    outcome: "holds" | "fails" | "yields" | "unchecked" | "refused" // pass follows from it
    headline: string // holds or not, safety factor, deflection limit
    detail: string // one short sentence: where it is weakest (or why there are no numbers)
    pass: boolean | null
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
    vonMises: {
      value: number | null
      unit: "MPa"
      at: Vec3
      region: string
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
    safetyFactor: { min: number | null; target: number | null; at: Vec3 }
  }
  reactions: { itemId: string; name: string; force: Vec3; magnitude: number }[]
  appliedTotal: Vec3
  mesh: { nodes: number; elements: number; size: number }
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

- **Equilibrium** (`packages/solver-calculix/src/equilibrium.ts`, shared by the server, the solver
  tests and the solver bench): force and moment balance of the applied nodal loads and the nodal
  reactions. Force residual |Σ F| / S, moment residual
  |Σ (x − c) × F| / (S · L), with c the centroid of the mesh nodes, L its bounding-box diagonal and
  S = max(Σ |applied|, Σ |reaction|), a sum of magnitudes (never the magnitude of a sum, which is
  rounding noise for a self-balanced load such as a torque or opposing pressures). The larger
  residual ≤ 0.1% → pass, ≤ 1% → warn, else fail (refused). Scales are a branded `Scale` type, so
  a residual cannot be divided by an unchecked quantity.
- **Singularity**: after the main solve, re-solve with local refinement (½ size) around the top
  stress hot spots. A hot spot whose peak grows > 10% and sits on a `sharpConcave` edge or a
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
  wall, tab or plate; holes and bosses by their names. Examples: "the top of the base, next to
  hole1", "the inside corner between the base and the wall", "the edge of hole1 on the top of the
  base", "the R5 mm fillet between the base and the wall", "the corner where the top of the wall,
  the outer face of the wall and the −X side of the part meet". Raw face ids (`f12`) never appear
  in verdicts, check messages or regions; tests assert no text matches `/\bf\d+\b/`.
- Safety factor = yield / von Mises (nodal), minimum over trusted surface nodes; `at` is where.
- `results.probe { at: Vec3 | selector }` → values at a point (interpolated) or min/max/mean over
  faces (`PointProbe | RegionProbe`). Each carries `trusted`; `trusted: false` comes with
  `untrustedReason`, naming the nearest excluded singularity (the type has no untrusted value
  without a reason). A point is trusted when the node of its element nearest to it is. Face
  statistics leave excluded nodes out; when every node is excluded they cover all nodes and are
  `trusted: false`.
- `results.render { field: "vonMises" | "displacement" | "safetyFactor" | "mesh" | "setup", view: "iso" | "+X" | …, deformed?: number, width, height }` →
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
    without them); the range uses trusted vertices only. Factor of safety is anchored to the
    target, not the data: the scale is [0, 2·target] ([0, 2] with no target), red at or below
    the target, blue at 2·target and above (drawn blue, not grey, with "Above 4: shown blue"),
    and the target marked like the yield (`model.barColour` maps bar position to colour, so
    both legends draw the same bar); displacement starts at 0. Callouts quote the summary's extremes (`summaryExtremes`), anchored
    to the nearest surface vertex, only the extreme that matters (`callouts` in `fields.ts`):
    "Max 274.1 MPa" for stress and displacement, "Min 1.44" for the factor of safety, in the
    legend's number format (`legendFormat`); notes use `formatNumber`. Excluded regions are
    hatched grey, labelled "Singular 1", "Singular 2". An extreme hidden in the chosen view
    becomes a note ("Max 48.64 MPa, hidden in this view") instead of a leader to the wrong spot.
  - Viewport colours live once, in `VIEWPORT_TOKENS` (`@loadpath/viewport` `tokens.ts`): the
    headless themes derive from it, the app's three.js colours import it, and
    `scripts/generate-tokens.ts` writes the `--vp-*`, `--fixture`, `--load` and `--fail` CSS
    variables to `tokens.css` (imported by `apps/web/src/styles.css`; a test fails while stale).
  - Setup glyphs (fixtures green, loads magenta) are drawn only on visible parts of their
    target faces; the key says how many target faces are hidden ("Fixture (1 face hidden in
    this view)").

## Core service (`apps/server`)

A library first, a process second.

```ts
createSession(opts: {
  workDir: string        // study folder: relative geometry and study paths resolve against it
  tools?: ToolPaths      // ccx, python, gmsh overrides (else LOADPATH_* env, else PATH)
  scratchDir?: string    // meshes and decks; default a fresh OS temp folder
  sweepLimit?: number    // largest study.sweep accepted; default 25
}): Session
session.connect(): SessionClient   // one live connection: { execute, close }; agents on it count as connected
session.execute(command: unknown, author: Author): Promise<CommandResult>   // decodes, validates, applies
session.subscribe(listener: (e: SessionEvent) => void): () => void   // returns unsubscribe
session.snapshot(): StudySnapshot   // everything the UI needs to draw: tree, geometry tessellation ref, results ref
```

`SessionEvent`: `command.applied { entry }`, `run.progress { stage: "meshing" | "solving" | "checking-singularities" | "post", pct }`,
`run.finished { summary }`, `run.failed { error }`, `run.cancelled { kind: "run" | "sweep", by }`, `geometry.changed`, `selection.rematched`,
`study.changed { reason: "undo" | "redo" | "open" }` (the whole study was replaced: clients
re-read the snapshot), `command.read { cmd, author, faces, at? }` (a look command answered:
`geometry.query`, `study.check`, `results.summary`, `results.probe`, `results.render`; nothing
changed and the snapshot is not rebuilt, so clients can show where an agent is looking),
`agents.paused { paused, by }`, `agents.connected { connected }`. Events are returned in the
command's `events` and pushed to subscribers.

**Busy.** While an import, `study.open`, `study.run` or `study.sweep` is in progress, only reads
answer (`geometry.query`, `study.check`, `results.summary`, `results.probe`, `results.render`,
`study.save`); every other command fails with `Busy`, whose message names the job and stage and
whose fix says, in terms every client has, how to know it ended: for a run, the `run.finished` or
`run.failed` event, or `results.summary`, which waits for a run in progress and answers with its
result.

**Cancel.** `study.cancel` stops the running `study.run` or `study.sweep`. It is allowed while
Busy, from people and agents, and is never recorded in history. The session aborts the job's
`AbortSignal` (`AnalysisInput.signal`), which interrupts the mesher and solver effects: their
child processes are killed and the solver's per-folder lock is released. The job's scratch
folders are then removed, `run.cancelled` is emitted, and the run's own reply fails with
`RunCancelled` (retry `never`: ask the user before running again). With nothing to cancel it
fails with `NothingToCancel`. The MCP tool is `study_cancel`; in the CLI, Ctrl-C during a run
cancels it, and a second Ctrl-C quits.

**Kept results.** A run that fails or is cancelled never clears the last good result. The
snapshot's `results` keep it, with `stale: true` and `staleReason` set to "Last run failed: …",
"Last run was cancelled." or "The study changed after this run.". A successful run or a newly
opened study clears the reason. Result reads (`results.probe`, `results.render`) still refuse
only when the study changed (`ResultsStale`).

**Verdict.** `verdict.outcome` is one of `VERDICT_OUTCOMES`, and both `pass` and the
headline's opening verb come from it through exhaustive maps (`verdictOf` in `@loadpath/study`, browser-safe, re-exported by the server and used by the web mock).
`holds` ("Holds:", pass true) means every criterion set is met. `fails` ("Fails:", pass false)
means at least one is not. `yields` ("Yields:", pass false) means the trusted safety factor is
below 1, target or not. `unchecked` (pass null) means nothing could be judged: no criteria, or
no safety factor. `refused` (pass null) means there are no trusted numbers. A failing headline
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
on `127.0.0.1` only: methods `execute { command, author }`, `snapshot`, `subscribe` (then
`{ method: "event", params }` notifications) and `unsubscribe`; closing the socket unsubscribes.
Each WebSocket is one `session.connect()` client: the distinct agent authors that sent commands
on open sockets are `snapshot.agents.connected`. `startServer({ onClientsChanged })` reports the
number of open sockets. `OPTIONS` preflights from allowed origins get 204 with CORS headers
without the token (browsers never send Authorization on a preflight).
HTTP on the same port: `GET /health` → `{ ok: true }`; binary payloads (tessellation, result
fields) at `GET /blob/:id` (octet-stream) with `GET /blob/:id/meta` →
`{ id, dtype, length, itemSize, bytes, contentType }`.
The desktop app starts this server; the web app connects to it; `loadpath mcp --connect` connects
to it so the user watches the agent work.

## Clients

**No built-in agent harness.** Users bring their own agent (Claude Code, Codex, Cursor, …) and
connect it through `loadpath mcp` (headless or `--connect` to the running app) or drive the CLI.
The apps ship no chat panel, model SDK or API keys; in-app agent features only show and control
an external agent (activity, cursor, author badges, pause, undo).

- `apps/web`: the UI (React 19, TanStack Router, Zustand, Tailwind v4, Base UI, React Three Fiber).
- `apps/desktop`: Electron shell that starts the server and loads the web UI.
- `apps/cli`: `loadpath run script.json`, `loadpath check`, `loadpath serve`, `loadpath mcp [--connect]`,
  `loadpath bench`. Exit code ≠ 0 when a script fails or a `--assert "sf>=2"` fails (scenario 4).
- `packages/mcp`: MCP tools (PRD list) over `session.execute`, built with `@modelcontextprotocol/sdk`.
  Tool input schemas generated from contracts. `results.render` returns an MCP image content block.
  Agent-authored commands get `author.kind = "agent"` and the client name.

## Layout

```text
apps/desktop apps/web apps/server apps/cli
packages/contracts       command + result schemas, units, selectors, errors
packages/study           study model, apply/undo, derived features, selector resolution, checks, file format
packages/viewport        three.js scene pieces (contours, legend, picking) + headless rasteriser
packages/mesher-gmsh     Gmsh adapter (+ python helpers)
packages/solver-calculix CalculiX adapter + .frd/.dat readers
packages/mcp             MCP tools
benchmarks/              verification suite (tier 1 analytic cases)
evals/                   agent task suite
examples/                sample STEP parts + study files
```
