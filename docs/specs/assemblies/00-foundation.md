# 00 · Assembly foundation: shared contracts and CalculiX spikes

One small commit that every other assembly spec builds on, so the parallel lanes never edit the
same contracts file, plus a set of CalculiX 2.24 deck spikes that settle the questions this plan
could not settle from the manual and the source alone. PARITY rows: none of its own; it unblocks
MA-2 and CN-1 to CN-11.

## 1. Goal and user story

- **Person (Maya):** nothing visible yet. After this lands, the tree has empty Connections and
  Connectors folders (hidden while empty, per DESIGN "show only folders that have content").
- **Agent:** `commands_describe` lists `contact.set` and `connector.add`; sending either answers
  `ConnectionNotAvailable` with a fix that says which build adds it, exactly as wave 0's stubs
  answer `AnalysisNotAvailable`.

The point is that specs 01 to 10 each fill their own files and never meet in `errors.ts`,
`geometry.ts`, `results.ts`, `units.ts` or the catalog.

## 2. Legacy vs Loadpath route

Legacy tools grew contact, connectors and per-body materials as separate dialogs bolted on over
decades, each with its own vocabulary. Loadpath declares the whole assembly vocabulary once, as
closed lists with exhaustive tables (the wave 0 pattern), so a connector kind or contact kind
that some layer forgot does not compile.

## 3. Contracts

All in `packages/contracts/src`, in one commit:

```ts
// geometry.ts
export const ITEM_KINDS = ["support", "load", "contact", "connector", "refine"] as const
// tree order: Connections sit between the part and fixtures in DESIGN's study tree, but items are
// stored grouped by kind; insertItem ranks by this list, so contact and connector come before refine.
export const ItemIdSchema = Schema.String.check(
  Schema.isPattern(/^(support|load|contact|connector|refine)-[1-9][0-9]*$/, {
    message:
      'Item ids look like "support-1", "load-2", "contact-1", "connector-3" or "refine-1"; see the study tree.',
  }),
).pipe(Schema.brand("ItemId"))
```

```ts
// commands/contact.ts (schemas complete here; specs 02, 05, 06 implement the behaviour)
export const CONTACT_KINDS = ["bonded", "free", "contact", "shrinkFit"] as const
export type ContactKind = (typeof CONTACT_KINDS)[number]

const Between = Schema.Tuple([TargetSelectorSchema, TargetSelectorSchema]).annotate({
  description: 'The two sides, e.g. ["body1", "body2"] or ["hole3", "pin1.surface"].',
})
const Friction = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })).annotate({
  description: "Coulomb friction coefficient, 0 to 1. Omit for frictionless.",
})

export const ContactBondedSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("bonded"),
  between: Between,
  name: OptionalName,
})
export const ContactFreeSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("free"),
  between: Between,
  name: OptionalName,
})
export const ContactContactSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("contact"),
  between: Between,
  friction: Schema.optionalKey(Friction),
  name: OptionalName,
})
export const ContactShrinkFitSchema = Schema.Struct({
  cmd: Schema.Literal("contact.set"),
  kind: Schema.Literal("shrinkFit"),
  between: Between,
  interference: Schema.optionalKey(
    LengthSchema.annotate({
      description: "Radial interference; omit to take it from the CAD overlap.",
    }),
  ),
  friction: Schema.optionalKey(Friction),
  name: OptionalName,
})
export const CONTACT_SETUP = [
  ContactBondedSchema,
  ContactFreeSchema,
  ContactContactSchema,
  ContactShrinkFitSchema,
] as const
```

```ts
// commands/connector.ts (schemas complete here; specs 07, 08, 09, 10 implement them)
export const CONNECTOR_KINDS = ["spring", "rigid", "bolt", "pin"] as const
export type ConnectorKind = (typeof CONNECTOR_KINDS)[number]

export const ConnectorSpringSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("spring"),
  from: supportOrLoadTarget("Faces at one end."),
  to: supportOrLoadTarget("Faces at the other end."),
  axial: StiffnessSchema, // along the line between the two faces' centres
  shear: Schema.optionalKey(StiffnessSchema), // across it; omit for none
  bending: Schema.optionalKey(RotationalStiffnessSchema),
  torsion: Schema.optionalKey(RotationalStiffnessSchema),
  name: OptionalName,
})
export const ConnectorRigidSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("rigid"),
  faces: Schema.NonEmptyArray(supportOrLoadTarget("Faces that move together as one rigid piece.")),
  name: OptionalName,
})
export const ConnectorBoltSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("bolt"),
  through: target("The coaxial holes the bolt passes through, head side first."),
  into: Schema.optionalKey(target("A tapped hole the bolt screws into, instead of a nut.")),
  size: Schema.Literals(BOLT_SIZES), // "M3" … "M24" (spec 08 table)
  grade: Schema.optionalKey(Schema.Literals(BOLT_GRADES)), // "8.8" default
  preload: Schema.optionalKey(ForceSchema), // spec 09
  name: OptionalName,
})
export const ConnectorPinSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("pin"),
  holes: target("The coaxial holes the pin passes through."),
  diameter: Schema.optionalKey(LengthSchema), // default: the smallest hole's
  rotation: Schema.optionalKey(Schema.Literals(["free", "locked"])), // default free
  axial: Schema.optionalKey(Schema.Literals(["free", "locked"])), // default locked (retained pin)
  name: OptionalName,
})
export const CONNECTOR_SETUP = [
  ConnectorSpringSchema,
  ConnectorRigidSchema,
  ConnectorBoltSchema,
  ConnectorPinSchema,
] as const
```

`commands.ts` adds `...CONTACT_SETUP` and `...CONNECTOR_SETUP` to `SetupCommandSchema` and
`MutatingCommandSchema`. `material.assign` gains `target` in spec 01's own commit (it is that
spec's file).

**Units** (`units.ts`, the one edit to it this plan makes): `stiffness` (N/mm, kN/mm, N/m,
lbf/in) and `rotationalStiffness` (N·mm/rad, N·m/rad, N·m/deg, lbf·in/rad), stored in N/mm and
N·mm/rad, with the bare-number and wrong-dimension errors the other dimensions have.
`StiffnessSchema` and `RotationalStiffnessSchema` in `quantities.ts`. A `ForceSchema` (force
only, no mass) is added if the loads spec has not added one; torque (LD-2) belongs to the loads
spec, not here.

**Error codes** (`errors.ts`, each a `Schema.TaggedError` with `ERROR_RETRY`):

| Code                       | Retry       | Raised by                                                            |
| -------------------------- | ----------- | -------------------------------------------------------------------- |
| `ConnectionNotAvailable`   | `never`     | a contact or connector kind whose build has not landed (stubs)       |
| `BodiesOverlap`            | `after-fix` | two bodies share volume and no fit or bond explains it (spec 02)     |
| `NoInterface`              | `after-fix` | `contact.set` between sides that neither touch nor come within reach |
| `TieIncomplete`            | `after-fix` | a bonded pair whose tie leaves faces unconnected (spec 03)           |
| `ContactNotConverged`      | `after-fix` | the contact solve stopped without converging (spec 05)               |
| `ContactSlips`             | `after-fix` | friction cannot hold the load and nothing else does (spec 05)        |
| `HolesNotCoaxial`          | `after-fix` | a bolt or pin through holes that do not share an axis (08, 10)       |
| `ConnectorOnSupportedFace` | `after-fix` | a connector's faces are already held by a support or tie (07)        |

**Problem codes** (`PROBLEM_CODES`): `ConnectionNotAvailable`, `ConnectionProposed` (warning:
detected, not confirmed), `ConnectionUnconfirmed` (error: detected and has no safe default),
`BodiesOverlap`, `NoInterface`, `TieGapTooLarge`, `ContactUnheldBody` (warning),
`ConnectorOnSupportedFace`, `HolesNotCoaxial`, `NoBodyMaterial`.

**Quality check ids** (`QUALITY_CHECK_IDS`): `ties` (spec 03), `bodyBalance` (spec 03 first,
every spec after), `contact` (spec 05), `connectors` (spec 07).

**Catalog** (`catalog.ts`): entries for `contact.set` and `connector.add` with one example
each. **Every catalog example decodes** (existing test).

**MCP budget.** Measured on 2026-12-07 with the harness in
`packages/mcp/test/agent-interface.test.ts`: `study_apply` is 3,472 of its 3,600 allowance and
the total is 29,625 of 30,000. Two new setup commands add about 35 characters to the
`study_apply` enum and about 230 for their first examples, which does not fit. This commit
therefore trims, never raises: `setupExamples` (`packages/mcp/src/schemas.ts`) keeps the first
two `load.add` examples instead of all five (the rest stay in `commands_describe` and the
skill reference), which frees about 300. The commit records the measured before and after
numbers in the test's comment, as earlier trims did. No new MCP tool is added by any assembly
spec: setup goes through `study_apply`, proposals through `study_check`, forces through
`results_summary`.

## 4. Study model and file format

`Counters` gains `contact` and `connector` (both 0 on load of any older file); the item union
gains `ContactItem` and `ConnectorItem` shells (`kind`, `command`, targets, `suppressed`,
`createdBy`) so the tree, history, undo, `item.update`, `item.remove` and `item.suppress` work
for them before their solvers exist. Study file v4 is claimed by spec 01, which also lands the
material table; this commit writes no new file version (a v3 file has no such items, so its
decode is unchanged).

`ANALYSIS_KIND[type].items` (study-types owns the file) must gain entries for the two new item
kinds or it does not compile. This commit writes them, agreed with the study-types spec
(README, interface I1): static `used`/`used`; modal and buckling `asBonded`/`used`; thermal
`asBonded`/`ignored`; thermal stress `used`/`used`. `asBonded` is a new `ItemUse` member: the
type solves a no-penetration pair as bonded and says so in a note, because a linear
perturbation step cannot hold a one-sided contact.

## 5. Mesher

None.

## 6. Solver deck: CalculiX spikes

**Status: run on 2026-12-07, both ccx 2.24 builds (the PaStiX build the product uses and the
conda-forge SPOOLES build), same verdicts and numbers on both. Six answer their question; three
fail as asked and their specs are revised (06, 08, 09).** The decks, the expected numbers with
their sources and each spike's result are in `benchmarks/spikes/assemblies/` (one folder per
spike); `bun run --cwd benchmarks spikes:assemblies` re-runs them all and exits 1 if a verdict
changes, and `benchmarks/test/spikes-assemblies.test.ts` checks the same with the PaStiX build in
`bun run test`. Each spike answers one question the plan depends on; a failing spike changed the
owning spec before it is built, not after.

| Spike                    | Question                                                                                                                                                                                                                                    | Owner spec | Result                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tie-c3d10-gap`          | `*TIE, POSITION TOLERANCE=` ties C3D10 faces 0.1 mm apart and transfers load; does `ADJUST=NO` keep the gap; are unconnected nodes listed in `*WarnNodeMissMasterIntersect.nam`?                                                            | 03         | **Pass.** Stretch 1.9072e-3 mm against σL/E = 1.9048e-3; `ADJUST=NO` keeps the slave face at x = 20.1 (the default moves it to 20.0); the 7 nodes beyond the master are reported. The file is `<job>_WarnNodeMissTiedContact.nam` and also lists slave nodes a support holds, so spec 03 reads misses from the log.                                           |
| `s2s-c3d10`              | `TYPE=SURFACE TO SURFACE` penalty contact on C3D10 faces converges for two blocks pressed together; `*CONTACT PRINT` CF, CFN, CFS with `SLAVE=`/`MASTER=` in `.dat`                                                                         | 05         | **Pass**, exact: normal force 1000 N over 100.0 mm², pressure 10.0 MPa at every point, displacement p H/E + p/K to the printed digit; 6 increments, 12 iterations.                                                                                                                                                                                            |
| `mortar-c3d10`           | Does `TYPE=MORTAR` accept C3D10 on both sides in 2.24 (the manual does not say; `.dat` labels mention quad-lin mortar)?                                                                                                                     | 05         | **Pass as asked; not adopted.** Runs and carries 1000 N, but interior pressures 7.81 to 10.11 MPa, none at the edge nodes, 69 iterations against 12, and CF refused for mortar pairs. Spec 05 keeps face-to-face penalty.                                                                                                                                     |
| `contact-determinism`    | The same contact deck run twice gives byte-identical `.frd` (the face-to-face path removes contacts "in an aleatoric way" after divergence, manual §6.10.2)                                                                                 | 05         | **Pass for converging runs** (identical apart from the `.frd`'s date and time lines). The removal after a divergence draws from an unseeded gfortran `random_number`, which gfortran seeds from the operating system, so spec 05 always writes `*CONTROLS, PARAMETERS=CONTACT` with alea = 0 (accepted, identical runs). 1 and 4 threads differ in round-off. |
| `hard-is-linear`         | `PRESSURE-OVERCLOSURE=HARD` prints the warning that it becomes LINEAR (`surfacebehaviors.f`): Loadpath never writes HARD                                                                                                                    | 05         | **Pass**, plus a second warning: "K must be strictly positive".                                                                                                                                                                                                                                                                                               |
| `clearance-negative`     | `*CLEARANCE, VALUE=-0.02` on a coaxial S2S pair gives an interference fit (manual §7.14 says only one value per pair, face-to-face only)                                                                                                    | 06         | **Fail.** Against Lamé's 126 MPa: bore displacement −16% (coarse) and −3.3% (fine), pressure 1.8 to 782 MPa, a third of the area. Exact on flat faces. Stand-in, passed: the interference written into the slave face's nodes (−0.85% coarse, −0.17% fine, pressure 125.7 MPa). Spec 06 **revised**.                                                          |
| `spring-plain-nodes`     | SPRING2 between two plain nodes carrying rigid-spider rotations as translations, in a linear `*STATIC`, with `*SPRING, ORIENTATION=`                                                                                                        | 07         | **Pass**, exact on axes turned 45°: 0.3 and −0.2 mm, 7.5e-4 and −2.5e-4 rad.                                                                                                                                                                                                                                                                                  |
| `beam-rotation-equation` | A B31 beam whose end node's dofs 4 to 6 appear in `*EQUATION` cards (tied to a plain node's translations) carries bending and torsion into a solid; ccx expands B31 to C3D20R with a "knot", so this is the riskiest assumption of the bolt | 08         | **Fail.** B31 `CIRC` is refused; on a B32 `CIRC` the rotation terms are dropped without a word (tip 0.94 mm against 0.085). ccx keeps them only at a knot. Stand-in, passed: B32 `CIRC` with a 1 mm free stub at each end forcing the knot (−0.67%, −0.59%, twist +2.2%). Spec 08 **revised**.                                                                |
| `pretension-beam`        | `*PRE-TENSION SECTION, ELEMENT=` on a short B31 in series with two real B31 halves: `*CLOAD` on the pretension node in step 1, `*BOUNDARY, FIXED` in step 2 holds the cut; does shear still pass through the cut?                           | 09         | **Fail.** The preload is exact (10,000 N) and FIXED holds it, but no shear or bending crosses the cut (7e9 mm, no error) and without knots the bolt is 32% soft (11,020 N against 11,374 after load). Stand-in, passed: knots at the cut plus Loadpath's five cross-cut equations (11,369 N; shear, rotation and twist within 2.1%). Spec 09 **revised**.     |

There are nine spikes. The decks have 48 to 648 C3D10
elements, from a structured generator (`make_decks.py`, no Gmsh), and each runs in 0.05 to 3.2 s;
a spike takes 0.05 to 9 s in all.

Found on the way, beyond the nine questions:

- The `*BEAM SECTION, SECTION=CIRC` data line is the two axis lengths, the diameter twice
  ("8., 8."), not the radius spec 08's example wrote; B31 expands to C3D8I, B32 to C3D20R.
- A force on a B32 node that is not a knot lands on one expanded node: a two-element bar pulled at
  its end stretches 27% too far (79% with eight elements). Every node where a connector loads a
  beam must be a knot (specs 08 and 09 put stubs there).
- ccx refuses CF for mortar pairs, and prints no CSTR in the `.dat` for them.
- On a curved face, CF's normal force is a resultant, not the pressure times the area (3,204 N
  against 3,953 N in the fit spike); spec 06 reads the fit pressure from CSTR.

## 7. Results and verdict

New quality check ids and verdict notes are declared; their behaviour belongs to later specs.

## 8. UI

`apps/web/src/lib/item-kinds.tsx` gains `CONTACT_UI` and `CONNECTOR_UI` tables keyed by
`ContactKind` and `ConnectorKind` (icon, tooltip, panel), with "not available yet" entries that
the owning specs replace. The command bar's Fixtures menu gains a Connections and a Connectors
group, disabled with the reason in the tooltip until their specs land.

## 9. Verification

None; the spikes are tests, not benchmarks (their expected values are closed forms, kept in each
spike's `expected.json`).

## 10. Tests and the guard

- Contracts: every new catalog example decodes; every new error code is in `ERROR_RETRY`
  (compile-time) and in ARCHITECTURE's table (existing test); `ItemIdSchema` accepts
  `contact-1` and `connector-12`.
- Session: `contact.set` and `connector.add` answer `ConnectionNotAvailable` with a fix;
  `study.check` lists it as an error problem; history, undo, suppress and remove work on the
  shells (`apps/server/test/run-check-agree.test.ts` gets a case per refusal).
- MCP: `agent-interface.test.ts` passes at the same or a lower total.
- Spikes: `benchmarks/test/spikes-assemblies.test.ts` runs the nine spikes with the product's
  ccx and fails if any verdict differs from the one recorded in its `expected.json` (about 40 s).
- **Guard:** `test/no-kind-switch.test.ts` extends its banned patterns to contact and connector
  kinds (`kind === "bolt"`, `case "shrinkFit"`), allowed only in the table files named by
  specs 02 to 10. A type test adds a fifth connector kind in `// @ts-expect-error` and proves
  each table fails to compile without it.

## 11. Files touched and owned

Owns, for this commit only: `packages/contracts/src/geometry.ts` (item kinds, id pattern),
`commands/contact.ts` and `commands/connector.ts` (new), `commands.ts` (two spreads),
`errors.ts`, `results.ts` (problem and check ids), `units.ts`, `quantities.ts`, `catalog.ts`;
`packages/study/src/model.ts` (counters, item shells), `analysis-kinds.ts` (item use entries,
agreed with study-types); `packages/mcp/src/schemas.ts` (`setupExamples`) and the budget
comment; `apps/web/src/lib/item-kinds.tsx`; `apps/web/src/gallery/coverage.ts`;
`test/no-kind-switch.test.ts`. The spikes: `benchmarks/spikes/assemblies/` (decks,
generator, runner, expected and recorded results) and `benchmarks/test/spikes-assemblies.test.ts`.

## 12. Dependencies and effort

Depends on wave 0 (landed). Blocks every other assembly spec. Effort **S** (contracts) plus
**S** (spikes: done).

## 13. Open questions

- None of its own; see the README for the founder questions the spikes feed.

## Reconciled

This spec landed with the loads and study-types foundations as one refactor. See "Reconciled when
the three foundation specs landed together" in
[loads-elements-results/00](../loads-elements-results/00-prep-kind-registries.md): in short,
`KindNotAvailable` replaces `ConnectionNotAvailable`, and the MCP trim there replaces the "first two
`load.add` examples" trim here.
