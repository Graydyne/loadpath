# 03 · Bonded across a gap or between meshes that do not match

PARITY row: **CN-2**. PRD: H5. Wave 2, W2-bodies (tie half).

## 1. Goal and user story

- **Maya**'s welded frame comes from CAD with the gusset 0.1 mm short of the flange: a
  modelling gap, not a design feature. Loadpath proposed "0.1 mm apart over 800 mm²: bond across
  the gap?"; she confirms. The run ties the faces and the quality list says "Ties: every face of
  the gusset's bond is connected; the joint carries 4.2 kN, as statics says."
- **The agent** sends `contact.set {kind: "bonded", between: ["Gusset", "Flange"]}` (the
  proposal's fix). If the tie leaves part of the faces unconnected, the run is refused with
  `TieIncomplete` naming where, and the agent tells the user instead of reporting a number.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                                                                                          | Loadpath                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The user picks source and target faces, a "pinball" or position tolerance, and whether to adjust nodes. A slave node beyond the tolerance is silently left free; the joint is softer than the user thinks and no check says so. | Faces come from the detected interface; the tolerance is the measured gap plus a margin; slave and master sides are chosen by rule (finer mesh and unsupported side as slave). Every slave node left unconnected is counted, located and refuses the run. |
| Bonded "incompatible mesh" is a solver option the user must know to switch on.                                                                                                                                                  | Coincident faces share nodes (spec 01); everything else bonded is a tie. The user never chooses between the two.                                                                                                                                          |

## 3. Contracts

No new command: `contact.set {kind: "bonded"}` (spec 00 schema) on an interface whose shape is
`parallelGap`, `coaxial` with clearance, or a small `overlap` (bonding a press fit on purpose)
becomes a tie. `ContactBondedSchema` stays without a tolerance field: the tolerance is derived.

Quality check `ties`:

```ts
// results.ts: the check message is words; value is the largest unconnected share
{ id: "ties", status: "pass" | "warn" | "fail", message: string, value?: number }
```

Problem `TieGapTooLarge` (warning, before the run) when a bonded pair's gap is above the
proposal reach (spec 02): "The gusset and flange are 0.6 mm apart: bonding them adds stiffness
the CAD does not have." It warns rather than refuses, because the person named the pair.

## 4. Study model and file format

None beyond the contact item. The tie's sides and tolerance are derived at run time from the
interface and the mesh, never stored, so a re-import re-derives them.

## 5. Mesher

Nothing new for gaps: the two faces are separate and meshed separately already. For an
overlapping pair bonded on purpose, spec 01 left the pair unfragmented, so the two bodies mesh
independently. The mesher returns each body's element faces on the interface faces
(`faceElementFaces` of a face belongs to exactly one body when the face is not shared).

## 6. Solver deck

New adapter input and writer, `packages/solver-calculix/src/ties.ts` (shared with the
loads-elements-results spec's mixed shell and solid work, README interface I7):

```ts
export interface Tie {
  readonly name: string // "T1"
  readonly slave: readonly ElementFace[]
  readonly master: readonly ElementFace[]
  readonly tolerance: number // mm
}
// SolveRequest gains: readonly ties: readonly Tie[]
```

Rules, each from the CalculiX 2.24 manual §7.132 (*TIE) and `ties.f`:

- Surfaces are element-face based (`*SURFACE, TYPE=ELEMENT`), one slave and one master per
  `*TIE`; one line under the card (the manual forbids more).
- **Tolerance** = gap + 0.25 × the slave side's local element size. ccx's default (2.5% of a
  typical element size) is too small for a real gap and would leave nodes free.
- **ADJUST=NO** when the gap is above 1% of the local element size, so ccx does not move slave
  nodes across a real gap (which would change the geometry and the element quality); with a
  smaller gap ccx's default adjust is kept, which closes CAD round-off.
- **Slave side**: a node on the slave surface "cannot be used as dependent node in other SPC's or
  MPC's" (§7.132). The side with no support, load, connector spider or sliding equation is the
  slave; when both sides carry one, the finer side is the slave and its constrained nodes are
  left out of the slave surface (they stay connected through the support). Otherwise the finer
  mesh is the slave.
- **Unconnected slave nodes** come from the log, not from the `.nam` file. ccx prints
  "no tied MPC generated for node N" for each slave node with no master face within the
  tolerance; the adapter reads those node numbers and groups them by the tie whose slave surface
  holds them into `SolveResult.tieMisses: { tie: string; nodes: number[] }[]`. ccx also writes
  `<job>_WarnNodeMissTiedContact.nam` (`gentiedmpc.f`; not `WarnNodeMissMasterIntersect.nam`), on
  every run, and it lists both the missed nodes and slave nodes whose dof a support already holds
  ("DOF 2 of node 10001 is not active; no tied constraint is generated"): reading the file would
  report every support on a tied face as a miss (13 such nodes in the spike's fully tied deck).

```text
*SURFACE, NAME=T1S, TYPE=ELEMENT
412, S3
413, S1
…
*SURFACE, NAME=T1M, TYPE=ELEMENT
9051, S2
…
*TIE, NAME=T1, POSITION TOLERANCE=0.35, ADJUST=NO
T1S, T1M
```

Spike `tie-c3d10-gap` (spec 00) **passed** on both ccx builds
(`benchmarks/spikes/assemblies/tie-c3d10-gap/`): two C3D10 bars with non-matching meshes 0.1 mm
apart, tied with tolerance gap + 0.25 h and `ADJUST=NO`, stretch 1.9072e-3 mm against
σL/E = 1.9048e-3 (0.13%); `ADJUST=NO` keeps the slave face at x = 20.1 while ccx's default moves
it onto the master at x = 20.0; and the seven slave nodes beyond a narrower master are exactly
the ones the log reports. Bonded coaxial pairs (a bonded press fit) use the same writer.

## 7. Results and verdict

- **`ties` check.** Fail when any slave node of a tie is unconnected over more than 1% of the
  slave area (by the nodes' tributary area); warn above 0; pass at 0. The message says where, in
  place words: "Part of the gusset's bond is not connected: 12% of its face, along the edge
  nearest the web." Its fix proposes a mesh refinement on the slave face (`mesh.refine`), which
  shrinks the triangles that miss the master, or, when the gap varies more than the tolerance,
  says to fix the CAD.
- **`bodyBalance`** (spec 01) now includes tie forces: the forces a tie carries are the MPC
  reactions, recovered as the sum of each body's internal nodal forces on its tie nodes. A tie
  that drops load shows up as a body out of balance, which is the check that a tied joint
  carries what statics says.
- **Singularity**: the edge of a tied region on a coarse master behaves like a support edge.
  The singularity classifier (`apps/server/src/pipeline/singularity.ts`) adds tie boundaries to
  the "support or load boundary" set, so a peak there that grows on refinement is excluded with
  the reason "the edge of a bonded joint".
- **Verdict note** when ties ran: "The gusset is bonded to the flange across a 0.1 mm gap." When
  `TieGapTooLarge` was raised: the note repeats it.

## 8. UI

- The Contact panel for a bonded gap pair shows the gap in its description ("0.10 mm apart; the
  faces are tied across it").
- After a run, an incomplete tie draws the unconnected slave region in the fail colour while its
  check row is hovered (the `UnderConstrained` hover pattern).
- No tolerance field anywhere.

## 9. Verification

| Case                           | Setup                                                                                                                                      | Reference                                                                       | Tolerance                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | -------------------------- |
| `cantilever-tied-incompatible` | `cantilever-end-load`'s beam cut at mid-length into two bodies 0.05 mm apart, halves meshed at 2 mm and 3.5 mm (`mesh.refine` on one half) | Existing `cantilever-end-load` formula (tip deflection and root bending stress) | 2% displacement, 5% stress |
| `split-bar-tied`               | `split-bar-bonded` with a 0.1 mm gap, bonded                                                                                               | `axialBarElongation`                                                            | 2%                         |
| `tie-incomplete`               | Two plates where the master is narrower than the slave by 20%                                                                              | `ties` fails, run refused with the location                                     | exact outcome              |

The gap adds no compliance in the formula; a 0.05 mm gap on a 100 mm beam is inside the 2%.

Known error, accepted for now: `split-bar-tied` passes on its elongation while the stress beside its
bond is wrong. Where the nodes of the two bonded faces do not line up, CalculiX's `*TIE` disturbs
the stress next to the joint: the peak shown there is 119 MPa (111 MPa before 2026-12-31) where the
exact stress is 100 MPa. The elongation frozen on that date, 0.0476288 mm, is not an improvement on
the 0.0476246 mm before it: the exact value is 0.047619 mm, and both are off for the same reason.

### Stress beside a bond

The error is not only this bar's. Against the same meshes tied by CalculiX's face-to-face contact,
which carries a uniform stress across such a joint exactly, `*TIE` read single places 48 % too low
and 121 % too high on a bar, a bent bar, a doubler plate and an upright on a base. It stopped within
2.4 element sizes of the bond, a finer mesh did not settle it, and swapping the slave side did not
help. So the `ties` check (`apps/server/src/pipeline/bond-stress.ts`) no longer passes a bond only
because it is connected:

- Two meshes line up when every node has a partner straight across the gap, within 1 % of an element.
  Then nothing is said.
- Otherwise the trusted stress within 3 element sizes of the bond, on both bodies, is taken at twice
  its reading. A low reading is never the peak, so waiting for the peak to be there would miss it.
- The check warns when the verdict is read there, or when twice that stress would govern it. If
  neither, it passes and says the stress there is approximate.

Twice is an allowance taken from four shapes, not a bound. The numbers themselves are not changed.

## 10. Tests and the guard

- Solver (`packages/solver-calculix/test/ties.test.ts`): deck text for a tie; tolerance and
  ADJUST rules; misses read from the log's "no tied MPC" warnings, never from the `.nam` file
  (a recorded log and `.nam` from the spike as the fixture); slave side excludes SPC nodes.
- Server (`apps/server/test/ties.test.ts`): `bodyBalance` passes across a tie; an incomplete tie
  is refused with words; the singularity classifier treats a tie edge as a boundary.
- **Guard (the bug class: a joint softer than it looks).** The adapter's `SolveResult` type makes
  `tieMisses` required, and `summary.ts` cannot build a static summary without consuming it (the
  `ties` check is in the static type's check list), so a solve with ties but no tie check does
  not compile. A deck test fails if any `*TIE` is written without `POSITION TOLERANCE`.

## 11. Files touched and owned

Owns: `packages/solver-calculix/src/ties.ts` (new), the tie lines of `deck.ts`, tie-miss reading from the log
in `readers.ts`, `types.ts` (`Tie`, `tieMisses`); `apps/server/src/pipeline/request.ts` (tie
mapping; coordinate with spec 01 by landing after it), `summary.ts` (ties check),
`singularity.ts` (tie edges); the gap description in the Contact panel; the three benchmark
cases.

## 12. Dependencies and effort

Depends on 00, 01, 02. Parallel with 04 and with 07 (disjoint files; `request.ts` changes are
in separate functions, merged in order). Effort **M**.

## 13. Open questions

- None beyond spec 02's tolerance question.
