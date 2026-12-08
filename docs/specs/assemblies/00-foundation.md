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

Before specs 03 to 10 build, one agent runs these hand-written decks against the bundled
`ccx` (both the conda-forge SPOOLES build and the PaStiX build) and checks each in as a
fixture with an assertion test, `packages/solver-calculix/test/spikes.test.ts`. Each spike
answers one question the plan depends on; a failing spike changes the owning spec before it is
built, not after.

| Spike                    | Question                                                                                                                                                                                                                                    | Owner spec |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `tie-c3d10-gap`          | `*TIE, POSITION TOLERANCE=` ties C3D10 faces 0.1 mm apart and transfers load; does `ADJUST=NO` keep the gap; are unconnected nodes listed in `*WarnNodeMissMasterIntersect.nam`?                                                            | 03         |
| `s2s-c3d10`              | `TYPE=SURFACE TO SURFACE` penalty contact on C3D10 faces converges for two blocks pressed together; `*CONTACT PRINT` CF, CFN, CFS with `SLAVE=`/`MASTER=` in `.dat`                                                                         | 05         |
| `mortar-c3d10`           | Does `TYPE=MORTAR` accept C3D10 on both sides in 2.24 (the manual does not say; `.dat` labels mention quad-lin mortar)?                                                                                                                     | 05         |
| `contact-determinism`    | The same contact deck run twice gives byte-identical `.frd` (the face-to-face path removes contacts "in an aleatoric way" after divergence, manual §6.10.2)                                                                                 | 05         |
| `hard-is-linear`         | `PRESSURE-OVERCLOSURE=HARD` prints the warning that it becomes LINEAR (`surfacebehaviors.f`): Loadpath never writes HARD                                                                                                                    | 05         |
| `clearance-negative`     | `*CLEARANCE, VALUE=-0.02` on a coaxial S2S pair gives an interference fit (manual §7.14 says only one value per pair, face-to-face only)                                                                                                    | 06         |
| `spring-plain-nodes`     | SPRING2 between two plain nodes carrying rigid-spider rotations as translations, in a linear `*STATIC`, with `*SPRING, ORIENTATION=`                                                                                                        | 07         |
| `beam-rotation-equation` | A B31 beam whose end node's dofs 4 to 6 appear in `*EQUATION` cards (tied to a plain node's translations) carries bending and torsion into a solid; ccx expands B31 to C3D20R with a "knot", so this is the riskiest assumption of the bolt | 08         |
| `pretension-beam`        | `*PRE-TENSION SECTION, ELEMENT=` on a short B31 in series with two real B31 halves: `*CLOAD` on the pretension node in step 1, `*BOUNDARY, FIXED` in step 2 holds the cut; does shear still pass through the cut?                           | 09         |

Every spike deck is a few dozen elements and runs in under a second.

## 7. Results and verdict

New quality check ids and verdict notes are declared; their behaviour belongs to later specs.

## 8. UI

`apps/web/src/lib/item-kinds.tsx` gains `CONTACT_UI` and `CONNECTOR_UI` tables keyed by
`ContactKind` and `ConnectorKind` (icon, tooltip, panel), with "not available yet" entries that
the owning specs replace. The command bar's Fixtures menu gains a Connections and a Connectors
group, disabled with the reason in the tooltip until their specs land.

## 9. Verification

None; the spikes are tests, not benchmarks.

## 10. Tests and the guard

- Contracts: every new catalog example decodes; every new error code is in `ERROR_RETRY`
  (compile-time) and in ARCHITECTURE's table (existing test); `ItemIdSchema` accepts
  `contact-1` and `connector-12`.
- Session: `contact.set` and `connector.add` answer `ConnectionNotAvailable` with a fix;
  `study.check` lists it as an error problem; history, undo, suppress and remove work on the
  shells (`apps/server/test/run-check-agree.test.ts` gets a case per refusal).
- MCP: `agent-interface.test.ts` passes at the same or a lower total.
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
`test/no-kind-switch.test.ts`; `packages/solver-calculix/test/spikes.test.ts` and
`test/fixtures/spikes/*.inp`.

## 12. Dependencies and effort

Depends on wave 0 (landed). Blocks every other assembly spec. Effort **S** (contracts) plus
**S** (spikes, can run in parallel with spec 01).

## 13. Open questions

- None of its own; see the README for the founder questions the spikes feed.

## Reconciled

This spec landed with the loads and study-types foundations as one refactor. See "Reconciled when
the three foundation specs landed together" in
[loads-elements-results/00](../loads-elements-results/00-prep-kind-registries.md): in short,
`KindNotAvailable` replaces `ConnectionNotAvailable`, and the MCP trim there replaces the "first two
`load.add` examples" trim here.
