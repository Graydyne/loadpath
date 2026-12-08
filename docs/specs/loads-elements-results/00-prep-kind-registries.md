# 00 · Preparatory refactor: one file per kind, so lanes never share a file

Refines: nothing in PARITY's matrix; it is the enabling change for waves 4, 5 and parts of 1 and 6.
Effort: **M** (one agent, about four days). Must land before any other spec in this folder, and
before the matching specs in `docs/specs/assemblies/` and `docs/specs/study-types/` start editing
the files listed under "Collision map".

## 1. Goal and user story

Nobody outside the team sees this change. Its users are the agents building the other specs:

- **A person** building torque in one worktree and **another** building elastic supports in a
  second worktree each merge without a conflict, because neither edits a file the other does.
- **An agent via MCP** sees no difference except that `commands_describe {"name": "load.add"}`
  now explains when to use each kind (text that used to sit in the `study_apply` description), and
  that a kind this build cannot solve yet is refused with `KindNotAvailable` and a fix, never a
  decode error.

## 2. Legacy vs Loadpath route

Legacy tools are monoliths; adding a load type touches a dialog class, a solver writer and a
results reader that nobody else can edit at the same time. Loadpath already solved this once for
analysis types (wave 0: declare every type up front with stub entries, one table per layer). This
spec applies the same move to **item kinds**: declare every planned load, fixture and element kind
now, with its final contract and a stub implementation, and give each kind its own file in each
layer. A lane then edits only `…/<kind>.ts` files it owns. Tables still use mapped types
(`{ readonly [K in LoadKind]: … }`), so a kind with no entry still does not compile.

Why not a code generator for barrels: a generated `index.ts` still conflicts when two lanes
regenerate it. Why not "add your line at the end": two appends to the same list are adjacent
lines, which git reports as a conflict. Pre-declaring is what wave 0 did, and it worked.

## 3. Contracts

### 3.1 Kind lists, declared once

`packages/contracts/src/commands/load.ts` keeps `LOAD_KINDS`, `LoadAddSchema` and `LOAD_SETUP`,
but each member schema moves to `commands/loads/<kind>.ts`:

```ts
// packages/contracts/src/commands/load.ts (after)
export const LOAD_KINDS = [
  "force",
  "pressure",
  "gravity",
  "bearing",
  "remote", // today
  "torque", // 02
  "centrifugal", // 03
  "mass", // 05 (also used by docs/specs/study-types modal)
  // "temperature" is reserved for docs/specs/study-types (LD-11); its owner adds the line here
  // in this same refactor if that spec is ready, otherwise as its own first commit.
] as const
```

`packages/contracts/src/commands/support.ts` moves the single `SupportAddSchema` into a union of
per-kind schemas in `commands/supports/<kind>.ts`. The three existing kinds keep their exact JSON:

```ts
export const SUPPORT_KINDS = [
  "fixed",
  "sliding",
  "pinned", // today: same JSON as now
  "components", // 06 and 07 (FX-5, FX-6)
  "symmetry", // 08 (FX-4)
  "elastic", // 09 (FX-8)
  "remote", // 04 (LD-8: remote displacement and rigid connection to a point)
] as const
```

`ITEM_KINDS` in `packages/contracts/src/geometry.ts` becomes
`["support", "load", "refine", "shell", "beam", …]`, adding `shell` and `beam` (specs 11 to 14).
`connector`, `contact` and `thermal` belong to the other spec folders; whoever lands this refactor
adds every item kind the three folders have specified by then, in one commit, and
`ANALYSIS_KIND[type].items` gets an entry for each (`"ignored"` until its spec lands).

Each new kind's schema in its file is the **final** schema from its spec (sections 3 of specs
02 to 09 and 10 to 15), so later lanes never change a contract another lane reads.

### 3.2 Availability

```ts
// packages/contracts/src/kinds.ts (new)
export interface KindAvailability {
  readonly available: boolean
  readonly when: string
}
```

`when` is the one sentence `commands_describe` prints per kind ("a twisting moment on faces, about
an axis from the part"). Every per-kind contracts file exports `<KIND>_KIND: KindAvailability`.
`COMMAND_CATALOG` lists examples only for available kinds.

A command naming an unavailable kind decodes (so the error is precise), then the session refuses
it with the new error:

```ts
// errors.ts
KindNotAvailable: { message: 'This build cannot apply a torque yet.',
                    fix: 'Use a remote load with a moment instead, or update Loadpath.' }  // retry "never"
```

### 3.3 Units added once (`packages/contracts/src/units.ts`, `quantities.ts`)

| Dimension           | Internal | Accepted units                                         | Used by |
| ------------------- | -------- | ------------------------------------------------------ | ------- |
| `moment`            | N·mm     | `N*m`, `N·m`, `Nm`, `N*mm`, `kN*m`, `lbf*in`, `lbf*ft` | 02, 04  |
| `angle`             | rad      | `deg`, `°`, `rad`                                      | 04, 07  |
| `foundationModulus` | N/mm³    | `N/mm^3`, `MPa/mm`, `N/cm^3`, `lbf/in^3`, `pci`        | 10      |

`stiffness` and `rotationalStiffness` are added by assemblies 00 and `time` by study-types 00,
each in its own commit; whichever of the three lands second rebases (different lines in the same
table: a trivial conflict at most). `angularVelocity` already exists (rad/s, rpm). Two new quantity schemas: `MomentSchema` (sign
"positive"; the direction carries the sense) and `DisplacementSchema = quantitySchema("length",
"any")` (signed; "-0.2 mm"), plus `RotationSchema = quantitySchema("angle", "any")`.

### 3.4 Error and problem codes, declared once

Added to `LOADPATH_ERRORS` and `ERROR_RETRY` (all `"after-fix"` unless noted) and, where a
pre-solve check raises them, to `PROBLEM_CODES`:

`KindNotAvailable` (never), `NoAxis`, `RemoteNoRotation`,
`ComponentsNothingHeld`, `SymmetryNotPlanar`, `SymmetryMissesPart`, `SymmetryNotOnBoundary`, `MassWithoutBodyLoad` (problem only, warning), `SymmetryAvailable` (problem only, info), `TrussMechanism` (problem only, error), `PathNotChain`,
`ElasticNoNormal`, `ShellThicknessMissing`, `ShellNotThin`, `MidSurfaceFailed`,
`BeamSectionInvalid`, `BeamNoOrientation`, `SpeedOverspeed` (problem only, warning).

`QUALITY_CHECK_IDS` gains `"idealisation"` (specs 10 to 14 fill it: whether a shell or beam
model is valid for this part's proportions). It is declared here, in the one commit that edits
the list, and reports `pass` with no message until those specs land.

### 3.5 Results command split

`packages/contracts/src/commands/results.ts` (417 lines) splits into `results/probe.ts`,
`results/render.ts`, `results/clip.ts` (`ClipSchema`, `PlacedClipSchema`), `results/list.ts`
(`ResultsListSchema`, `ListPathSchema`, `LIST_FIELDS`) and `results/export.ts`, re-exported by
`results.ts` with identical exports. Specs 20 and 21 then own disjoint files.

### 3.6 MCP surface: trim to make room

`study_apply` is at 3,472 of its 3,600-character allowance and the whole surface at 29,625 of
30,000 (measured with the tool list on 2026-12-07). Nothing in this folder may raise either
(`packages/mcp/test/agent-interface.test.ts`). This refactor:

- replaces the two glossary sentences of `study_apply` ("Supports: fixed (…) … gravity (the part's
  own weight).", about 430 characters) with one line, about 120 characters:
  `Kinds of support.add and load.add, and when to use each: commands_describe {"name": "load.add"}.`
- moves each kind's gloss into its `when` (3.2), which `commands_describe` prints with the schema
  and examples (no budget: it is a reply, not a definition);
- changes `setupExamples()` from one example per setup command to **three fixed examples**
  (`support.add`, `load.add`, `material.set`) plus "More: commands_describe". Today every new
  setup command adds about 90 characters of example; the three folders add six setup commands
  (`contact.set`, `connector.add`, `thermal.add`, `shell.set`, `beam.set`, `body.idealise`),
  which would cost about 540 and break the cap. After this change a new command costs only its
  name in the command enum (about 15 characters). This replaces the assemblies folder's planned
  "first two `load.add` examples" trim (its README, MCP budget): one change, done here;
- splits `packages/mcp/src/skill/loadpath-fea.md` into `skill/sections/<topic>.md` joined at
  build time, so each lane adds its own paragraph file (`skill/sections/kinds/<kind>.md`).

After the trim `study_apply` should measure about 2,900 (glossary −310, examples about −260);
the six new commands then add about 90 in names, ending near 2,990 of 3,600. The guard test's
caps stay as they are; the commit records measured before-and-after numbers in the test's
comment, as earlier trims did.

Results tools are the tight ones: `results_render` is at 2,452 of 2,500. The study-types folder's
T1 (its README, "Tool budget": field enums become a described string) frees about 200 there.
Specs 15 (`diagram`) and 21 (new clip forms) add to `results_render` and land **after** T1;
their PRs measure and must stay under 2,500.

### 3.7 Per-kind files in every layer

| Layer             | Table (keyed by kind)                                                                               | Per-kind file                                            |
| ----------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| contracts         | `LOAD_SCHEMAS`, `SUPPORT_SCHEMAS`, `*_KIND` availability                                            | `contracts/src/commands/{loads,supports}/<kind>.ts`      |
| contracts catalog | examples per kind (`LOAD_VARIANTS` today)                                                           | the same file exports `examples`                         |
| study             | `LOAD_KIND`, `SUPPORT_KIND`: title, sentence, intent words, kinematic rows, checks, expect matching | `study/src/kinds/{loads,supports}/<kind>.ts`             |
| solver adapter    | `LOAD_PARTS`, `SUPPORT_PARTS`: request item → `DeckPart`                                            | `solver-calculix/src/parts/{loads,supports}/<kind>.ts`   |
| server            | `LOAD_REQUEST`, `SUPPORT_REQUEST`: study item → adapter item                                        | `server/src/pipeline/request/{loads,supports}/<kind>.ts` |
| web               | `LOAD_UI`, `SUPPORT_UI` (moved from `item-kinds.tsx`) plus a `Fields` component                     | `web/src/lib/kinds/{loads,supports}/<kind>.tsx`          |
| viewport          | `GLYPHS`: how a kind is drawn, app and headless                                                     | `viewport/src/glyphs/<kind>.ts`                          |
| gallery           | states per kind                                                                                     | `web/src/gallery/areas/kinds/<kind>.tsx`                 |
| report            | uses `LOAD_KIND[k].title` and the sentence; no per-kind file                                        | –                                                        |

Today's `switch (c.kind)` sites move into these files: `request.ts` (lines 147–231),
`setup-items.ts` (`titleOf`), `describe.ts`, `kinematics.ts` (`heldFaces`), `constraints.ts`
(`supportRows`), `loads.ts` (`compileLoads`), `expect-loads.ts`.

### 3.8 The deck becomes parts

`packages/solver-calculix/src/deck.ts` today writes one material, C3D10 and the static block. Every
spec in this folder (and connectors, contact, thermal) needs to add nodes, elements, model cards or
step cards. The deck becomes a fixed order of sections, each filled by parts:

```ts
// packages/solver-calculix/src/parts/types.ts
export interface ExtraNode {
  readonly key: string
  readonly at: Vec3
} // key: "remote-2/ref"

export interface DeckPart {
  /** Stable, unique per request item ("load-3"); prefixes every set and element name it makes. */
  readonly id: string
  readonly nodes?: readonly ExtraNode[]
  readonly elements?: readonly {
    readonly type: ElementType
    readonly elset: string
    readonly connectivity: readonly (number | string)[][]
  }[]
  /** Model-data cards after materials and sections, before *STEP. */
  readonly model?: (ids: NodeIds, out: string[]) => void
  /** Homogeneous constraints, as today's CompiledConstraints (kept for the rigid-body rank check). */
  readonly constraints?: CompiledConstraints
  /** Cards inside the step: valued *BOUNDARY, *CLOAD on reference nodes, *DLOAD. */
  readonly step?: (ids: NodeIds, out: string[]) => void
  readonly output?: (ids: NodeIds, out: string[]) => void
  /** This part's loads as ccx's equivalent nodal forces, for equilibrium (as CompiledLoads). */
  readonly nodalLoads?: NodalForces
  /** Nodes whose reactions this part reports (a support), by key or mesh index. */
  readonly reactionNodes?: readonly (number | string)[]
}

/** Node ids after the mesh's: assigned in part-id order, so the same request writes the same deck.
 *  This is the one extra-node allocator shared with docs/specs/assemblies (its connectors/nodes.ts,
 *  interface I6): one file, created by whichever folder lands first. */
export interface NodeIds {
  readonly of: (key: string) => number
}
```

Order of the deck: heading, mesh nodes, extra nodes, mesh elements, part elements, materials,
sections (the mesh's solid section and parts' sections), sets, part `model` cards sorted by part
id, homogeneous `*EQUATION` and `*BOUNDARY`, then the step from `STEPS[kind]` with each part's
`step` and `output` cards appended in part-id order. Writes stay `out.push` into one array (the
existing stack-overflow note in `static-step.ts`).

The byte-for-byte rule holds: the existing kinds compile to parts that reproduce today's deck
exactly, and `bun run bench` must give the same `benchmarks/report.json`.

### 3.9 Fields declared ahead, so lanes fill them instead of adding them

Shared schemas that several lanes would otherwise each extend get their optional fields now,
unused until the owning spec lands (each annotated with the spec that fills it):

- `GeometryIndex.idealisation?` (10) and `GeometryIndex.symmetry?` (08 phase 2) in `geometry.ts`.
- `LIST_FIELDS` gains `N`, `V2`, `V3`, `T`, `M2`, `M3` (14, 15; if study-types' field catalogue per analysis type lands first, they go there instead); `results.list` and
  `results.probe` gain `layer?` (11) and `stats?` (20), refused with `KindNotAvailable` until
  their spec lands.
- `StageTimings.resolve.kind` (30, 31) and `RegionSummary.checkedBy` (31) in `results.ts`.
- `benchmarks/src/formulas.ts` splits into `benchmarks/src/formulas/<case>.ts` with a generated
  index (the index is regenerated by `bun run bench:index`, so two lanes adding cases both
  regenerate rather than hand-edit it; the generator sorts, so the outputs merge cleanly).

## 4. Study file changes

None. Study files store each item's command; adding kinds is additive, so v3 files open
unchanged. A file using a new kind opened by an older build fails with `StudyFileInvalid` naming
the kind, which is the right answer. (Spec 10 bumps the version for idealisation.)

## 5. Mesher

None.

## 6. Solver deck

No new keyword. The acceptance is that every current benchmark deck is byte-identical before and
after (`benchmarks/runs/calculix-decks/`).

## 7. Results, verdict and trust impact

None. `KindNotAvailable` appears in `study.check` as an error problem for an item of an unavailable
kind loaded from a file written by a newer build, so `study.run` refuses it as it refuses
`AnalysisNotAvailable`.

## 8. UI

`LoadPanel.tsx` and `FixturePanel.tsx` render `LOAD_UI[kind].Fields` instead of branching on
kind. Unavailable kinds are left out of the command bar menus and the ⌘K palette (not greyed:
a greyed item that can never be used in this build is noise).

## 9. Verification

- `bun run bench`: `benchmarks/report.json` byte-identical.
- Every benchmark deck byte-identical (diff of `benchmarks/runs/calculix-decks/`).

## 10. Tests at module boundaries, plus the guard

- `packages/contracts/test/kinds.test.ts`: every kind has a schema, an availability and at least
  one example when available; unavailable kinds decode and the session answers `KindNotAvailable`.
- `test/kind-registry.test.ts` (new guard): for each table in 3.7, the keys equal
  `LOAD_KINDS`/`SUPPORT_KINDS`; extends `test/no-kind-switch.test.ts` to fail on
  `case "torque"`, `kind === "remote"` and the like outside `kinds/`, `parts/`, `request/`,
  `lib/kinds/`, `glyphs/` folders.
- A type-level test adds a ninth load kind under `// @ts-expect-error` and proves each table fails.
- `packages/mcp/test/agent-interface.test.ts` passes unchanged; a new assertion that
  `study_apply` ≤ 3,300 characters keeps the room the trim made for the specs that follow.
- `apps/web/test/agent-parity.test.ts` unchanged.

## 11. Files touched and owned

Owns, for this change only: every file in 3.7's table, `commands/load.ts`, `commands/support.ts`,
`commands/results*.ts`, `units.ts`, `quantities.ts`, `errors.ts` (codes in 3.4),
`results.ts` (`PROBLEM_CODES`, `QUALITY_CHECK_IDS` rows), `geometry.ts` (`ITEM_KINDS`),
`study/src/analysis-kinds.ts` (`items` rows only), `solver-calculix/src/deck.ts`, `steps.ts`
(part hooks), `loads.ts`, `constraints.ts`, `types.ts`, `server/src/pipeline/request.ts`,
`web/src/lib/item-kinds.tsx`, `LoadPanel.tsx`, `FixturePanel.tsx`, `gallery/coverage.ts`,
`mcp/src/tools/setup.ts`, `mcp/src/skill/`.

## 12. Dependencies and effort

Depends on nothing. **M**. Blocks every other spec here except 30, 40–42 and 50.

## 13. Open questions for the founder

1. One refactor for all three spec folders, or one per folder in sequence? One is cheaper and
   avoids three rounds of the same table edits; it needs the other two folders' kind lists
   frozen first.
2. Should unavailable kinds be hidden from `commands_describe` entirely (proposed: listed with
   "not in this build"), so agents reading the docs of a newer version are not confused?

## Reconciled when the three foundation specs landed together

The loads `00`, assemblies `00` and study-types `00` specs landed as one refactor. Where they
overlapped, this is what was built:

- **One refusal.** `KindNotAvailable` (contracts `kinds.ts`, `kindNotAvailable`) replaces the
  assemblies' `ConnectionNotAvailable`, for every family: "This build cannot apply a torque yet."
  It names the kinds of the same command the build does apply, and is retried "never". It is also
  a `study.check` error for an item of such a kind in a study a newer build wrote.
- **`noun` on every kind.** `KindAvailability` has `noun` ("a torque", "a bolt") beside
  `available` and `when`, so the refusal reads as a sentence without a second table.
- **Availability is a type.** `kindEntry` keeps `available` as a literal, so `AvailableLoadKind`
  and `AvailableSupportKind` are types. The web's UI tables are keyed by them: menus never offer a
  kind the session refuses, and flipping a kind to available fails to compile until it has its UI
  file (`apps/web/src/lib/kinds/`).
- **MCP trim.** The loads spec's three fixed examples replace the assemblies' "first two
  `load.add` examples". The spec says `material.set`; the command is `material.assign`.
  Measured: `study_apply` 3,472 to 1,973, `results_render` 2,452 to 2,396 (study-types T1, its
  `field` a described string), total 29,625 to 28,070. The `study_apply` allowance went down from
  3,600 to 3,300, with its own assertion.
- **Study file stays v3.** Counters for the new item kinds are written only once one is used, and
  item shells exist in the model only. v4 stays with assemblies spec 01.
- **Expected holds.** `study_check`'s expected-support kinds are pinned to `HOLD_KINDS` (fixed,
  sliding, pinned), so the planned fixture kinds do not grow its schema before they are built.
- **Catalog examples.** A family with no available kind shows its first kind's example, and its
  summary says "Not in this build yet".
- **Guard.** `test/no-setup-kind-switch.test.ts` fails on a comparison or `case` on a planned kind
  outside the per-kind folders. Files that still branch on a built kind are listed as legacy;
  that list may only shrink.
