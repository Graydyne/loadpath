# 01 · Bodies as first-class parts, and a material per body

PARITY rows: **MA-2** (a material per body) and **CN-1** (bonded touching bodies, compatible
mesh). PRD: M7, H5. Wave 2, W2-bodies (first half).

## 1. Goal and user story

- **Maya** opens `bracket-assembly.step`: an aluminium bracket bolted to a steel base. The tree's
  Parts folder lists "Bracket" and "Base plate" (the names from her CAD), each with its own
  material row. She picks aluminium 6061-T6 for the bracket and steel for the base. The run's
  verdict says which part is weakest, using that part's own yield: "Holds: safety factor 2.4
  against a target of 2. Weakest at the inside corner of the bracket."
- **The agent** asks `geometry_query {query: {kind: "body"}}`, gets two bodies with names,
  volumes and sizes, and sends one `study_apply` with two `material.assign` commands, each with a
  `target`. `results_summary` names the governing body and reports peaks per body.

## 2. Legacy vs Loadpath route

| Legacy (SolidWorks Simulation, Ansys Mechanical, Abaqus/CAE)                                                                                           | Loadpath                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every body needs a material picked by hand; a body without one blocks the mesh with a dialog. Bodies are named by the CAD tree, or "Solid1", "Solid2". | One default material applies to every body; a body gets its own only when it differs. Bodies keep their CAD names, and an unnamed body gets a place name ("the larger block"). |
| Stress is averaged across bimaterial interfaces at shared nodes in many default plots, which smears the jump in stress where steel meets aluminium.    | Stress is averaged only within a body, so the jump stays a jump; the safety factor at a node uses that body's yield.                                                           |
| Overlapping bodies are fused silently or fail meshing with an opaque error.                                                                            | Overlap is measured on import and named in words; nothing is fused silently (spec 02 decides what to do with it).                                                              |

Today Loadpath fuses touching bodies with `occ.fragment` (`packages/mesher-gmsh/python/common.py`
`load_step`) and solves them with one material. A probe on 2026-12-07 showed that `fragment` also
turns two overlapping boxes into three volumes, the overlap shared by both inputs
(`outDimTagsMap` lists it under each): an interference fit in the CAD is silently bonded today.
That is the bug class this spec closes.

## 3. Contracts

```ts
// geometry.ts: Body grows what people and agents need to name and pick a body.
export const BodySchema = Schema.Struct({
  id: BodyIdSchema,                       // "b3": the Gmsh volume tag, stable for one file
  handle: Schema.String,                  // "body1", "body2": by volume, largest first
  name: Schema.NullOr(Schema.String),     // the STEP product name when the file has one
  volume: Schema.Finite, bbox: BoxSchema, faces: Schema.Array(FaceIdSchema),
  centroid: Vec3Schema,
})

// query kinds: "body" joins FACE kinds for geometry.query and selectors.
{ "query": { "kind": "body" } }                 // every body
{ "query": { "kind": "body", "largest": 1 } }   // the largest
"body2"                                          // a name selector: every face of body 2
"Bracket"                                        // a CAD name, when unique, also resolves
```

`material.assign` gains an optional `target` (a selector whose faces are whole bodies):

```ts
export const MaterialLibrarySchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  material: Schema.Literals(MATERIAL_IDS),
  target: Schema.optionalKey(
    target('Bodies to give this material, e.g. "body2". Omit for every body without its own.'),
  ),
})
// MaterialCustomSchema likewise.
```

A target whose faces cover part of a body is refused at the boundary with `InvalidCommand`
("A material belongs to a whole body; "hole3" is part of body 2. Use "body2".").

`ResultSummary` (static member) adds `bodies: { body: string; name: string; material: string;
peakVonMises: number | null; minSafetyFactor: number | null }[]`, in body order, and
`peaks.governing` gains `body: string` (the handle). These are additive fields; the summary's
schema version follows contracts' existing rule.

MCP: no new tool. `geometry_query`'s `kind` enum gains `"body"` (about 10 characters).
`study_apply` needs no change (the `target` key is documented in the command's own catalog
entry, served by `commands_describe`).

## 4. Study model and file format

```ts
// packages/study/src/model.ts
export interface BodyMaterial {
  readonly target: Target           // re-matched like any target; its members are bodies
  readonly material: Material
}
export interface Materials {
  readonly default: Material | null // every body without its own
  readonly bodies: readonly BodyMaterial[]
}
export interface Study { …; readonly materials: Materials /* replaces `material` */ }

/** The one lookup every layer uses. */
export const materialOfBody = (study: Study, body: BodyId): Material | null
```

`material.assign` without a target replaces `default`; with one, it replaces any entry whose
bodies overlap, splitting nothing (a later assignment wins per body). `NoMaterial` becomes
`NoBodyMaterial`, raised per body without a material ("The base plate has no material.") with
a fix naming the command. History sentences: "Set the bracket to Aluminium 6061-T6".

**Study file v4** (`packages/study/src/file.ts`, migration in `file-v3.ts`): `material`
becomes `materials: { default, bodies: [] }`, and `counters` gains `contact: 0, connector: 0`.
v1 and v2 files migrate through v3 as today. Saving writes v4. A v3 study opens with exactly
the behaviour it had: one material for every body, touching bodies bonded. Bodies are matched
on re-import by the same fingerprint machinery as faces (`rematch.ts`), using volume, centroid
and bounding box, so a body's material survives a re-export.

File version claims: v4 belongs to this spec. If the study-types thermal spec needs a file
change, it lands in the same v4 when both are in flight, or as v5 after (README, interface I3).

## 5. Mesher

`packages/mesher-gmsh/python/common.py` and `import_step.py`, after agreeing the change with
the robust-import work (PARITY wave 2 note):

1. **Design invariant: the mesh topology is a function of the STEP file only.** Connection
   settings never change which faces exist, so face ids, named sets and re-matching are
   unaffected by `contact.set`. Specs 02 to 06 separate interfaces after meshing (spec 04's
   unzipping), never by fragmenting differently.
2. `load_step` fragments touching bodies as today, but first finds overlaps:
   `gmsh.model.occ.fragment` returns `outDimTagsMap`, and a result volume listed under two inputs
   is an overlap. Overlapping pairs are reported and **left out of the fragment** (fragmenting
   them would merge the overlap into one shared volume), so each keeps its own CAD shape for
   spec 06. Fragmenting is done twice when needed: once on copies to learn the map, once for real
   without the overlapping pairs. Determinism holds because the decision reads only the file.
3. Bodies: `describe_body` adds `name` from `gmsh.model.getEntityName(3, tag)`
   (`Geometry.OCCImportLabels` is on by default in Gmsh 4.15.2) when the last path segment is not
   the translator's own label (a probe of `examples/stacked-blocks.step` returns
   `"Shapes/Open CASCADE STEP translator 8.0 1/1/…"`, which is discarded), and `centroid` from
   `occ.getCenterOfMass(3, tag)`.
4. `mesh_step.py` returns `elementBody` (one body index per element, from the `volumes` loop that
   already gathers TET10 elements per volume) and `bodies` (the body ids in that order).
5. **Interface faces.** A face shared by two volumes after fragmenting is matched today by one
   `searchsorted` hit, so `faceElementFaces` lists one side only and the skin includes the
   interface. The mesher now returns, for each shared face, `interfaceSides: { [bodyId]:
ElementFace[] }` (both sides), and the skin leaves interface faces out. `faceElementFaces` of
   a shared face keeps one side for back-compatibility of loads (a load on an internal face is
   refused anyway by `study.check`, new problem `LoadOnInterface`).

`VolumeMesh` (`packages/mesher-gmsh/src/types.ts`) adds:

```ts
readonly bodies: readonly BodyId[]
readonly elementBody: Uint16Array               // element index → index into bodies
readonly interfaceSides: Readonly<Record<FaceId, Readonly<Record<BodyId, readonly ElementFace[]>>>>
readonly overlaps: readonly { readonly a: BodyId; readonly b: BodyId; readonly volume: number }[]
```

`mesh.bin` stays byte-identical for a single-body part (every current benchmark).

## 6. Solver deck

The adapter's `Material` becomes a table (this is the multi-body material table the thermal
spec needs, README interface I2):

```ts
export interface SolverMaterial {
  readonly name: string            // "M1", "M2": deck names
  readonly E: number; readonly nu: number; readonly density: number
  readonly expansion: number | null      // 1/K, for thermal stress
  readonly conductivity: number | null   // mW/(mm·K), for heat
  readonly specificHeat: number | null   // for transient heat (later)
}
export interface SolveRequest { …; readonly materials: readonly SolverMaterial[]; readonly elementMaterial: Uint16Array }
// HeatRequest.conductivity is replaced by the same two fields.
```

`deck.ts` writes one `*ELSET` and one `*SOLID SECTION` per material, in material order:

```text
*MATERIAL, NAME=M1
*ELASTIC
6.89000000000e+04, 3.30000000000e-01
*DENSITY
2.70000000000e-09
*MATERIAL, NAME=M2
*ELASTIC
2.00000000000e+05, 2.90000000000e-01
*DENSITY
7.85000000000e-09
*ELSET, ELSET=EM1
1, 2, 3, … (elements of bodies with M1)
*ELSET, ELSET=EM2
…
*SOLID SECTION, ELSET=EM1, MATERIAL=M1
*SOLID SECTION, ELSET=EM2, MATERIAL=M2
```

A single-material request writes the deck it writes today, byte for byte (the `EALL` set and
`MAT` name), so `bun run bench` does not move. The server maps `materialOfBody` over
`mesh.bodies` in `apps/server/src/pipeline/request.ts`.

## 7. Results and verdict

- **Stress per body.** ccx's nodal stress (`*EL FILE`, S) is averaged over every element at a
  node, across bodies. For more than one material Loadpath instead averages the element tensors
  it already recovers from the integration points (`apps/server/src/pipeline/stress-recovery.ts`,
  the same extrapolation that reproduces ccx's average to 1e-4) **within each body**. A node on a
  bimaterial interface carries one value per body. Result fields gain a `resultNodes` layer: the
  skin vertices are (node, body) pairs, so the jump is drawn as a jump. For one material the
  fields are unchanged.
- **Safety factor** at a (node, body) is that body's yield over that body's von Mises. The
  minimum over trusted skin values names its body. A body without a yield has no safety factor;
  the verdict says which ("The base plate has no yield strength, so its safety factor is not
  checked.") and judges the others.
- **Peaks per body** in `bodies[]`; the headline speaks of the governing one. The report's
  material table lists every body with its material and source.
- **Body balance** (`bodyBalance` check): for each body, applied loads on it, reactions on it,
  and forces across its bonded interfaces (from the nodal internal forces of its own elements on
  interface nodes) sum to zero within 0.1%. For bonded bodies sharing nodes this is the check
  that the interface carries what statics says it must; it becomes the interface check for ties,
  contact and connectors in later specs.
- `FreeBody` keeps its meaning for now (spec 02 makes it read the connection graph); its fix no
  longer says "Loadpath cannot bond separate bodies yet": touching bodies are bonded.

## 8. UI

- **Tree** (DESIGN order: Part, Connections, Fixtures, …): the Part row becomes **Parts** when
  there is more than one body; each body is a row with its name and material in one line
  ("Bracket · Aluminium 6061-T6"). The default material is the Parts row's own material line.
  A body without a material shows the warning triangle.
- **Inspector**: the Material panel gains an "Apply to" selection box with body chips. Clicking
  a body in the viewport while it is open adds the whole body (a click picks the body, not the
  face, in this panel only).
- **Viewport**: hovering a body row outlines that body. In results, a thin dark line is drawn
  along bimaterial interfaces on the skin so the stress jump reads as intended.
- Words: body handles never appear in the UI; names come from CAD or the place namer ("the
  larger block", "the block on top"). This fixes `bodyLabel` in `packages/study/src/checks.ts`,
  which today writes "body b3" (a Gmsh tag) into `FreeBody` and `UnderConstrained` messages; it
  becomes `bodyWords(geometry, id)` in `places.ts`, and `packages/study/test/words.test.ts`
  fails on any problem message that matches `/\bb[0-9]+\b/` or `/\bf[0-9]+\b/`.

## 9. Verification

| Case (`benchmarks/cases/<id>`) | Geometry and setup                                                                                                                                                 | Reference                                                                                                                                                                                   | Tolerance                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `split-bar-bonded`             | `axial-bar`'s bar split at mid-length into two bodies (new part in `examples/make_parts.py`), one material                                                         | `axialBarElongation`, `axialBarStress` (existing formulas)                                                                                                                                  | 2% displacement, 5% stress               |
| `bimetal-bar`                  | Two strips side by side, 100 × 10 × 5 mm each, bonded along their length, steel (E 200 GPa) and aluminium (E 70 GPa), same ν = 0.3, pulled 10 kN with sliding root | Parallel bars: δ = FL / (E₁A₁ + E₂A₂), σᵢ = Eᵢ δ / L (Timoshenko and Gere, _Mechanics of Materials_, statically indeterminate axial members; check the edition's section before publishing) | 2% displacement, 5% stress in each strip |
| `stacked-blocks-two-materials` | `examples/stacked-blocks.step`, steel below and aluminium above, pressure on top, base held                                                                        | Statics: reaction equals the applied resultant; `bodyBalance` passes for each body                                                                                                          | 0.1%                                     |

Equal ν in `bimetal-bar` keeps the Poisson mismatch from adding interface stresses the
one-dimensional formula does not have.

## 10. Tests at module boundaries and the guard

- Mesher (`packages/mesher-gmsh/test/bodies.test.ts`): two touching boxes give two bodies and one
  shared face with both sides in `interfaceSides`, and no interface triangle in the skin; two
  overlapping boxes give two bodies, no shared volume and one `overlaps` entry; a single-body
  part's `mesh.bin` hash is unchanged.
- Solver (`packages/solver-calculix/test/materials.test.ts`): a one-material request writes
  today's deck byte for byte; a two-material request writes two sections covering every element
  once.
- Study (`packages/study/test/materials.test.ts`): assignment by body, override, re-match of a
  body after re-import, partial-body target refused, v3 → v4 migration.
- Server (`apps/server/test/bodies.test.ts`): per-body peaks; the safety factor uses each body's
  yield; the interface node carries two values.
- Web: `agent-parity.test.ts` maps "Apply to" to `material.assign {target}`.
- **Guard (the bug class: silent fusing).** `packages/mesher-gmsh/test/no-silent-fuse.test.ts`
  fails if any volume after `load_step` is mapped from two input volumes. A type-level guard:
  `SolveRequest` has no single `material` field, so no code path can give one material to a
  multi-body mesh by accident.

## 11. Files touched and owned

Owns: `packages/mesher-gmsh/python/common.py` (`load_step` fragment and overlap logic),
`import_step.py` (`describe_body`), `mesh_step.py` (element bodies, interface sides, skin), the
mesher TS types and schema; `packages/study/src/model.ts` (materials), `file.ts`, `file-v3.ts`
(new), `features.ts` (body handles and names), `places.ts` (body words), `resolve.ts` (body
selectors), `apply.ts` (`material.assign` handler), `checks.ts` (`NoBodyMaterial`,
`LoadOnInterface`); `packages/contracts/src/commands/material.ts`, `geometry.ts` (`BodySchema`,
query kind), `results.ts` (summary `bodies`); `packages/solver-calculix/src/deck.ts`,
`types.ts`; `apps/server/src/pipeline/request.ts`, `stress-recovery.ts` (per-body averaging),
`fields.ts`, `extremes.ts`, `summary.ts` (body balance, per-body peaks);
`packages/viewport/src/plot.ts` (interface lines); `apps/web` Parts rows and material panel;
`packages/report/src/sections.ts` material table rows; new benchmark cases and parts.

Coordinates with: the robust import and meshing work before editing `common.py` and
`import_step.py`; the study-types agents for `SolverMaterial` (they read it, this spec writes it).

## 12. Dependencies and effort

Depends on 00. Blocks 02 to 10. Effort **M**.

## 13. Open questions

- When a STEP assembly holds two instances of one part (two identical brackets), should they
  share one material row ("Bracket ×2") or show two? The plan shows two, named "Bracket" and
  "Bracket (2)".
