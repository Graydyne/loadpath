# Assemblies: implementation specs

Specs for PARITY wave 2 (W2-bodies, W2-connect, W2-contact): more than one body with a material
per body, bonded, free and contact pairs, shrink fits, and bolt, pin, spring and rigid
connectors. One file per buildable piece; each has the same 13 sections (goal and user story,
legacy vs Loadpath route, contracts, study model and file, mesher, solver deck, results and
verdict, UI, verification, tests and guard, files owned, dependencies and effort, open
questions).

Every CalculiX claim is from the 2.24 manual and source in
`.tools/ccx-pastix-build/work/CalculiX/ccx_2.24/`; every Gmsh claim was checked against the
installed Gmsh 4.15.2 (`.tools/env`). Where the manual leaves a question open, the spec names a
**deck spike** (spec 00) that must pass before the spec is built.

## The specs

| Spec                                                        | PARITY       | What it builds                                                                                                                                                                       | Effort |
| ----------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| [00 Foundation](00-foundation.md)                           | –            | Item kinds `contact` and `connector`, both command families as schemas with stubs, units, error and problem codes, the MCP trim, nine ccx spikes                                     | S + S  |
| [01 Bodies and materials](01-bodies-and-materials.md)       | MA-2, CN-1   | Named bodies, per-element body, interface sides, the multi-body material table, per-body stress, study file v4, no silent fusing of overlaps                                         | M      |
| [02 Connection detection](02-connection-detection.md)       | CN-1 to CN-5 | Finds every face pair (touching, gap, coaxial, point, overlap), proposes a connection with a reason, `FreeBody` on the connection graph                                              | M      |
| [03 Bonded ties](03-bonded-ties.md)                         | CN-2         | `*TIE` across gaps and non-matching meshes with derived tolerance; unconnected nodes refuse the run                                                                                  | M      |
| [04 Free pairs](04-free-pairs.md)                           | CN-3         | Node unzipping of a conformal mesh; overlap after loading reported                                                                                                                   | S      |
| [05 Contact](05-contact.md)                                 | CN-4         | Face-to-face penalty contact with derived stiffness, friction, two-step stepping, four trust checks, contact pressure                                                                | L      |
| [06 Shrink fit](06-shrink-fit.md)                           | CN-5         | Interference from B-rep radii written into the fit's node coordinates, fit pressure, holding torque, Lamé cross-check (revised: `*CLEARANCE` failed its spike)                       | M      |
| [07 Springs and rigid links](07-springs-and-rigid-links.md) | CN-10, CN-11 | The connector core: linear rigid spiders, extra-node allocator, dependent-dof guard, springs, rigid links, connector forces                                                          | M      |
| [08 Bolt connector](08-bolt-connector.md)                   | CN-7         | Bolts from coaxial holes, ISO size and grade tables, B32 shank with knot stubs between head and nut spiders, bolt safety factor (revised after its spike)                            | M      |
| [09 Bolt preload](09-bolt-pretension.md)                    | CN-8         | Built: a pretension node at the shank's head end (Loadpath's own equation; `*PRE-TENSION SECTION` fails with contact), two steps with `*BOUNDARY, FIXED`, joint constant, separation | M      |
| [10 Pin connector](10-pin-connector.md)                     | CN-9         | Radial (and optionally axial and tangential) spider per bore to one rigid pin axis; hole-edge stress excluded with reason                                                            | M      |

Total: one L, eight M, two S (plus the S spikes).

## Decisions that differ from the PARITY plan

- **Springs do not attach to `*DISTRIBUTING` reference nodes.** The manual (§7.41) says the
  reference node's displacement stays zero with `*DISTRIBUTING`, so a SPRINGA between two such
  nodes carries nothing. Every connector end is instead a Loadpath-written linear rigid spider
  (`*EQUATION`), spec 07.
- **One contact formulation per study, face-to-face penalty.** CalculiX forbids mixing node-to-
  surface, surface-to-surface and mortar in one deck (§7.22) and advises against node-to-face for
  quadratic elements such as C3D10 (§6.7.6). Mortar is not adopted: spike `mortar-c3d10` showed
  ccx accepts C3D10 for it, but with uneven pressures, no CF output and six times the iterations
  (spec 05). `HARD` overclosure is never written: ccx turns it into `LINEAR` with a warning.
- **Connection settings never change the mesh.** The mesh is a function of the STEP file only;
  free and contact pairs are separated afterwards by node unzipping (spec 04). Face ids, named
  sets and the mesh cache survive every `contact.set`.
- **`contact.set` has no tolerance and contact has no stiffness field.** Both are derived
  (gap + 0.25 h for ties; K = 10 E/h for contact) and stated in the results.

## Bugs found while writing these specs

1. **Overlapping bodies are silently fused today.** `load_step`'s `occ.fragment` turns two
   overlapping boxes into three volumes, the overlap shared by both (probe, 2026-12-07). An
   interference fit in a customer's CAD is solved as bonded with no word. Spec 01 fixes it and
   adds the guard `no-silent-fuse.test.ts`; spec 02 classifies the overlap.
2. **Interface faces appear in the skin and have one-sided element faces.** `mesh_step.py`'s
   `searchsorted` takes the first match only. Spec 01.
3. **`bodyLabel` writes Gmsh tags into problem messages** ("body b3"), against the plain-words
   rule. Spec 01, with a guard on every problem message.
4. **The `FreeBody` fix promises a feature** ("Loadpath cannot bond separate bodies yet"), while
   touching bodies are in fact bonded today. Spec 01 corrects the text; spec 02 rewrites the
   check on the connection graph.

## Build order and parallel lanes

```text
00 contracts ──► 01 ──► 02 ──┬─► 03 ─────────────┐
00 spikes ──────────────────┐ ├─► 04 ──► 05 ──┬─► 06
                            │ │               └─► 09 ◄── 08
                            └─┴─► 07 ──┬─► 08
                                       └─► 10
```

1. **00** first, as one commit (contracts and the MCP trim). The spikes have run (spec 00 section 6).
2. **01** alone: it touches the mesher, study file, solver request and stress recovery that every
   later spec reads.
3. Then three lanes at once: **02** (study, detection), **07** (solver connectors) and the spikes'
   follow-ups.
4. After 02: **03** and **04** in parallel. After 07: **08** and **10** in parallel.
5. After 04: **05** (the long pole).
6. After 05: **06**; after 05 and 08: **09**. 06 and 09 can run together if their step-list
   changes (`steps.ts`) are merged in order.

| Lane | Specs, in order              | Worktree can start when | Must not overlap with                                                                                     |
| ---- | ---------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------- |
| A    | 00 → 01                      | now                     | everything (sequential gate)                                                                              |
| B    | 00 spikes (done 2026-12-07)  | now                     | nothing (test fixtures only)                                                                              |
| C    | 02 → 03                      | 01 merged               | lane E in `apps/server/src/pipeline/request.ts` (separate functions; merge 03 after 07)                   |
| D    | 04 → 05 → 06                 | 02 merged               | lane C in `request.ts`; lane F in `steps.ts` (merge 06 before 09)                                         |
| E    | 07 → 08 / 10 (two worktrees) | 01 merged               | 08 and 10 own separate files (`bolt.ts`, `pin.ts`); both add rows in `connectors.ts` (separate functions) |
| F    | 09                           | 05 and 08 merged        | 06 in `steps.ts`                                                                                          |

Shared files and who owns each edit: `packages/contracts/src/*` (00 only, then each spec's own
fields in `results.ts` merged in order), `request.ts` (01, then 03, 04, 05, 07 as separate
functions), `summary.ts` (01, then one check per spec), `steps.ts` (05, 06, 09 in that order),
`singularity.ts` (one boundary rule each from 03, 05, 07, 08, 10).

Peak parallelism: four worktrees (C, D, E with 08 and 10 split) after 02 and 07 land.

## Interfaces with the other spec sets

With **`docs/specs/study-types/`** (modal, buckling, thermal, fatigue):

- **I1. `ANALYSIS_KIND[type].items`** gains `contact` and `connector` (spec 00 writes them; the
  study-types owners agree the values). A new `ItemUse` member **`asBonded`**: modal, buckling
  and thermal solve a contact or shrink-fit pair as bonded, with a note in their summary, because
  their linear perturbation and heat steps cannot hold a one-sided contact. Connectors are `used`
  in modal and buckling (springs and bolts add stiffness) and `ignored` in heat transfer.
- **I2. The multi-body material table.** Spec 01 replaces the adapter's single `Material` with
  `materials: SolverMaterial[]` and `elementMaterial: Uint16Array`; `SolverMaterial` carries
  `expansion`, `conductivity` and `specificHeat` so thermal and thermal stress read per-body
  properties, and `HeatRequest.conductivity` goes away. Thermal owns the heat deck lines for
  more than one material (`*CONDUCTIVITY` per `*MATERIAL`); spec 01 owns the table and the
  study's `materials`.
- **I3. Study file version.** Spec 01 claims v4. A study-types change to the file in the same
  period lands in v4 with it (one migration); otherwise v5 after.
- **I4. Fatigue of bolts.** Spec 09 reports bolt force before and after loading; the fatigue spec
  decides whether bolt fatigue (alternating force over the stress area) is in its scope and reads
  `connectors[]` rows if so.
- **Step lists.** Specs 05, 06 and 09 add steps to the static study (fit or preload, then load).
  Thermal stress (thermal then static) must compose with them: the thermal-stress spec owns the
  order "temperature step, fit or preload step, load step".

With **`docs/specs/loads-elements-results/`**:

- **I5. Per-element body and per-body recovery.** Spec 01's `elementBody`, `interfaceSides` and
  per-body averaging in `stress-recovery.ts` are what results features (section cuts, lists,
  probes, extremes) must use so a probe on an interface says which body.
- **I6. Shared deck pieces.** One extra-node allocator (`connectors/nodes.ts`) and one linear
  spider (`connectors/spider.ts`) for connectors and for the loads spec's remote loads, bearing
  loads and rigid fixtures; one patch imprinter (`imprint.py`) for bolt annuli and load patches.
  Whichever spec lands first owns the file; the other extends it.
- **I7. Ties.** Spec 03's `ties.ts` is the writer for the elements spec's shell-to-solid and
  mixed-mesh ties.
- **I8. Torque load.** Spec 06's slip benchmark needs a torque (LD-2) from the loads spec.
- **Result fields.** Contact pressure (spec 05) is a new field; the loads-elements-results spec
  owns `ANALYSIS_FIELDS` and the field catalogue.

## MCP budget

No assembly spec adds an MCP tool. Measured on 2026-12-07 with `agent-interface.test.ts`'s
harness: `study_apply` 3,472 of 3,600, total 29,625 of 30,000. Adding `contact.set` and
`connector.add` to the `study_apply` enum and first examples costs about 265 characters, so spec
00 trims `setupExamples` to the first two `load.add` examples (about 300 freed) and records the
new numbers in the test comment. The `"body"` and `"interface"` query kinds add under 30
characters to `geometry_query`, which has room under its 5,000 allowance. The budget is never
raised.

## Open questions for the founder

1. **Default for touching bodies** (spec 02): stay bonded by default with a stated reason
   (today's behaviour), or start every pair in a new multi-body import as a proposal to confirm?
2. **Overlapping bodies** (spec 02): a small coaxial overlap is proposed as a shrink fit and
   anything else refused with `BodiesOverlap`. Is refusing right, or should overlap default to
   bonded with a warning (closer to what other tools do)?
3. **Proposal reach** (spec 02): `max(0.05 mm, 0.002 × assembly diagonal)` as a fixed rule, or
   shown in settings?
4. **Rigid connector ends** (spec 07): every connector end is a rigid spider over the faces
   picked, which stiffens them. Acceptable for the first release with a note, or must flexible
   (distributing) ends be built, at a cost in solve time and complexity?
5. **Mortar contact** (spec 05): answered by the spike. ccx accepts C3D10 for mortar, but it did
   worse than penalty on every count and CF is refused for it, so one formulation (penalty) stays.
6. **Default friction** (spec 05): frictionless or μ = 0.2 for a confirmed contact?
7. **Contact in modal, buckling and thermal** (I1): solve as bonded with a note, or refuse those
   types when the study has contact?
8. **Bolt preload input** (spec 09): answered by the PRD (decision 1): a force only, at most the
   proof load; no torque. The panel offers 75% of proof as a force the person confirms.
9. **Imperial bolts** (spec 08): in this wave or later?
10. **Pin flexibility** (spec 10): rigid pin, or a beam per segment as for bolts (B32 with knot
    stubs, per the spike)?
11. **NAFEMS contact benchmarks** (spec 05): the Hertz and punch problems would strengthen the
    tier 2 set; this depends on the PRD's open licensing question.
12. **Instances** (spec 01): two copies of one part show as "Bracket" and "Bracket (2)" with their
    own material rows, or one row "Bracket ×2"?
