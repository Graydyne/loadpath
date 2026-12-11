# 05 · No-penetration contact, with or without friction

PARITY row: **CN-4** (and the contact engine CN-5, CN-6 and CN-8 reuse). PRD: **H9**. Wave 2,
W2-contact.

**Status: spikes ran (`benchmarks/spikes/assemblies/`); one formulation confirmed, mortar not
adopted, determinism revised.** `s2s-c3d10` passed exactly (normal force 1000 N, pressure 10.0
MPa at every point, displacement to the penalty formula). `mortar-c3d10`: ccx accepts C3D10 on
both sides but mortar does worse on every count this spec relies on (section 2). `hard-is-linear`
passed, with a second warning. `contact-determinism` passed for converging runs, but the random
removal after a divergence cannot be reproduced, so the deck always turns it off (section 6).

## 1. Goal and user story

- **Maya** checks a clamp: a jaw presses a block against an anvil. She confirms the proposed
  contact between jaw and block, sets friction 0.2 on it, and runs. The run area shows "Solving:
  increment 6, 80% of the load". The verdict: "Holds: safety factor 2.6 against a target of 2.
  Weakest at the jaw's tip. Trusted." Opening the checks shows "Contact: converged in 9
  increments; the largest overlap is 0.02% of an element; jaw and block each balance to 0.01%."
  A Contact pressure plot shows where the jaw bears.
- **The agent** sends `contact.set {kind: "contact", between: ["Jaw", "Block"], friction: 0.2}`
  and `study_run`. If the solve does not converge, `study_run` fails with
  `ContactNotConverged`, whose fix says what to try ("Start the jaw touching the block; it begins
  0.4 mm away and nothing holds it until it closes"), and there are no numbers to misreport.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                                             | Loadpath                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The user picks a formulation (node-to-surface, surface-to-surface, mortar), a penalty or "normal stiffness factor", a stick slope, slave and master sides, and increment controls. | Loadpath picks all of them and reports what it picked. The penalty slope is derived per pair from the softer side's modulus and the local element size, never a knob; the slave is the finer, unsupported side; increments start small and grow.                                                      |
| CalculiX's manual gives the penalty as "5 to 50 times the E-modulus" (§6.7.6) although its unit is force/length³: the advice silently assumes an element size of about 1 mm.       | K = c · E_soft / h, with h the slave side's local element size, dimensionally right on any part. The expected overlap is then p·h/(c·E), so c sets the overlap as a fraction of an element directly.                                                                                                  |
| A run that "completes" with large penetration, chattering pairs or a body that only balanced thanks to stabilisation is reported like any other.                                   | Four trust checks, each a plain-words verdict or a refusal: convergence of the increments, overlap as a fraction of the element size (with one automatic stiffening re-solve), chatter in the last increments, and force balance of every body including the contact forces CalculiX prints per pair. |
| Contact everywhere at once, or bonded everywhere.                                                                                                                                  | An incremental route: bonded by default where faces touch (spec 02), contact only where a person or agent chose it, each pair a separate CalculiX contact pair so its force is reported on its own.                                                                                                   |

**What CalculiX cannot do, and what stands in.** The brief's idea of choosing node-to-surface
or mortar per pair is not possible: "it is not allowed to mix NODE TO SURFACE, SURFACE TO
SURFACE, MORTAR and MASSLESS contact within one and the same input deck" (manual §7.22), and
"node-to-face contact is not recommended for quadratic elements" (§6.7.6) such as Loadpath's
C3D10. So the choice is per study, and today it is always face-to-face penalty
(`TYPE=SURFACE TO SURFACE`). Mortar (`TYPE=MORTAR`, §6.7.8: fewer iterations, costlier ones) was
to be adopted only if spike `mortar-c3d10` showed 2.24 accepts C3D10 on both sides and it passes this
spec's benchmarks at least as well, and would then have become the study-wide choice for
frictionless studies; it did not (below). Augmented Lagrangian contact (Simo and Laursen,
_Computers and Structures_ 42 (1992) 97–116, doi:10.1016/0045-7949(92)90540-G), which would
remove the penalty error, is not in CalculiX 2.24; the overlap check and the stiffening
re-solve stand in for it.

**Mortar is not adopted** (spike `mortar-c3d10`, both builds). ccx 2.24 runs it on C3D10 on both
sides and carries the load, but on two blocks pressed at 10 MPa it does worse than face-to-face
penalty on every count this spec relies on: interior nodal pressures from 7.81 to 10.11 MPa (face
to face: 10.0 at every point), no pressure at the 8 slave nodes on the face edges, a 0.62 N
sideways reaction in a frictionless press, 8 increments and 69 iterations against 6 and 12, and
`*CONTACT PRINT` CF refused ("can only be requested for contact of type SURFACE TO SURFACE"), so
the per-pair forces and the force-balance check below would have no source. Face-to-face penalty
is the one formulation.

## 3. Contracts

`contact.set {kind: "contact", friction?}` (schema in spec 00). Friction: CalculiX requires
μ > 0 on `*FRICTION` (`frictions.f`: "friction coefficient must be strictly positive"), so
`friction: 0` decodes to frictionless (no `*FRICTION` card), said once in the history
sentence.

Results:

```ts
// results.ts, static member, interfaces[] (spec 04) gains for contact pairs:
{
  between: [string, string]; kind: "contact"
  normalForce: number                  // N, CFN on the slave
  shearForce: number                   // N, CFS on the slave
  area: number                         // mm², the contact area CalculiX prints with CF
  peakPressure: { value: number; at: Vec3; region: string } | null   // trusted peak, MPa
  maxOverlap: { fraction: number; at: Vec3; region: string }         // of the local element size
  sliding: boolean                     // any point at μp (friction pairs)
  overlap: null                        // spec 04 field: null for contact pairs
}
// quality.checks gains id "contact": converged increments, overlap fraction, chatter
// run gains `increments: { taken: number; cutbacks: number; penaltyRaised: boolean }` when contact ran
```

Result field `contactPressure` (and `contactShear` for friction pairs), published per slave
face node, in `ANALYSIS_FIELDS.static` only when the study has a contact pair. Its plot name in
`packages/viewport/src/fields.ts` must be confirmed from a public source before it is added
(CLEAN-ROOM; PARITY rule); until then the legend reads "Contact pressure (N/mm^2 (MPa))".

`results.render {field: "contactPressure"}` draws it on the slave faces with the other bodies
ghosted; `results.probe` reads it on a contact face.

## 4. Study model and file format

None beyond the contact item. Settings the solver picks (K, stick slope, increments) are not
stored; they are derived per run and stated in the summary.

## 5. Mesher

- Coincident contact pairs: unzipped by spec 04 (matching node pairs).
- Gap and point pairs: the two bodies' faces are already separate.
- **Slave refinement.** The manual asks for a slave mesh "at least as fine as on the master
  side, preferably finer" (§6.7.6). The request builder adds a `mesh.refine`-equivalent size on
  the slave faces at 0.75 × the master's local size when the slave is not already finer. For a
  point or line contact (Hertz), the contact patch is far smaller than the auto size; the builder
  refines a ball around the closest points to one tenth of the smaller body's local radius of
  curvature (from `FaceInfo.radius`), so the contact radius spans several elements. These are
  derived refinements, shown as "Refined for contact" in the Mesh folder (read-only rows), and
  part of `meshKey`.

## 6. Solver deck

`packages/solver-calculix/src/contact.ts` (new):

```ts
export interface ContactPair {
  readonly name: string // "C1"
  readonly slave: readonly ElementFace[]
  readonly master: readonly ElementFace[]
  readonly slope: number // K, MPa/mm
  readonly friction: { readonly mu: number; readonly stickSlope: number } | null
  // no clearance: spec 06 writes a fit's interference into the node coordinates, never *CLEARANCE
}
export interface ContactControls {
  readonly initialIncrement: number // 0.1
  readonly minIncrement: number // 1e-5
  readonly maxIncrement: number // 0.25 (at least four increments, manual §6.7.8 advice)
}
// SolveRequest gains: contacts: readonly ContactPair[]; contactControls; stabilise: StabiliseSpring[]
```

- **Penalty**: K = c · E_soft / h_slave with c = 10, so for a contact pressure p the overlap is
  p·h/(10·E): 1e-4 of an element at p = E/1000. The c, and the reason, are a constant with a
  comment citing this spec, not a setting. Stick slope λ = K / 100 (manual §6.7.6: "about 100
  times smaller than the spring constant").

  **Stick slope K/10, tried and not adopted (2026-12-11).** Spike `press-point-contact` found
  Cattaneo–Mindlin's stick radius +9.3% with K/100 and +0.9% with K/10 (tolerance 5%). Every
  friction case was then run at both slopes through the product (one run each, load average 9 to 22):

  | Case                                   | K/100                                        | K/10                                          |
  | -------------------------------------- | -------------------------------------------- | --------------------------------------------- |
  | `friction-block-hold` (150 N, 0.75 μN) | passes; 9 increments, 2 cut-backs            | passes; 6 increments, 0 cut-backs             |
  | `friction-onset-below` (0.95 μN)       | passes; 7 increments, 1 cut-back, 190.00 N   | **refused**: 6 cut-backs in increment 2       |
  | `friction-block-slip`, `-onset-above`  | refused as they should be (springs 5.4%, 1%) | the same                                      |
  | preloaded bolt with μ = 0.2, pulled    | 6 + 6 increments, 0 cut-backs, C = 0.2905    | 6 + 6, 0 cut-backs, C = 0.2902; 6 more iters. |
  | preloaded skew bolt with μ = 0.2       | 6 + 6 increments, 0 cut-backs                | 6 + 6, 0 cut-backs; 14 more iterations        |

  (The two bolted rows are `preloaded-bolt-loaded` and `-skew` with friction added for the
  trial; no committed case has a bolted joint with friction.) With the stiffer stick slope a
  block held just below μN does not converge from its second increment on, so Loadpath would
  refuse a joint that holds. K/100 stays, and `cattaneo-mindlin-partial-slip` stays pending; its
  load sequence (P, then Q) is not in the product either.

- `PRESSURE-OVERCLOSURE=LINEAR`, never HARD (CalculiX reduces HARD to LINEAR with a warning,
  `surfacebehaviors.f`; Loadpath's log reader would rightly treat that warning as a changed
  model). Spike `hard-is-linear` confirmed the warning, "*WARNING reading *SURFACE BEHAVIOR:
  hard behavior is by default reduced to linear behavior", and a second one the reader must also
  treat as a changed model: "*WARNING reading *SURFACE BEHAVIOR: K must be strictly positive"
  (HARD has no slope; ccx falls back to its default).
- One `*SURFACE INTERACTION` per pair, so each pair's K and μ are its own.
- `*STATIC` with the increment controls; `*CONTACT PRINT, SLAVE=…, MASTER=…` with `CF` per pair
  (§7.23: CF, CFN, CFS, the contact area and the centre of the force, for face-to-face pairs;
  spike `s2s-c3d10`: the block is titled "statistics for slave set C1S, master set C1M" and its
  last line is the area, the normal force, negative in compression, and the shear force);
  `*CONTACT FILE` with `CSTR, CDIS` for the pressure and overlap fields.
- Geometry stays linear (no `NLGEOM`, PRD non-goal; also the manual's first convergence rule).
- **Two steps** when the study has friction or a shrink fit or a preload: step 1 brings the
  pairs into contact (the fit or preload, spec 06 and 09), step 2 adds the external loads. With
  frictionless contact only, one step. As built, a body that only one point or line contact holds
  is pressed onto it in a first step (spec 09's Built section, "Point contact").
- **Unheld bodies** (`ContactUnheldBody`, spec 02): a body held only through contact is singular
  until contact closes. Three SPRING1 elements per such body, at three non-collinear nodes on
  its largest face, each with k = 1e-6 × E × L (L the body's diagonal), hold it. The check
  below fails the run if they carry more than 0.1% of the load.

```text
*SURFACE, NAME=C1S, TYPE=ELEMENT
1204, S2
…
*SURFACE, NAME=C1M, TYPE=ELEMENT
88, S4
…
*SURFACE INTERACTION, NAME=SI1
*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR
1.38000000000e+06
*FRICTION
2.00000000000e-01, 1.38000000000e+04
*CONTACT PAIR, INTERACTION=SI1, TYPE=SURFACE TO SURFACE
C1S, C1M
*STEP
*STATIC
0.1, 1., 1.e-5, 0.25
*CONTROLS, PARAMETERS=CONTACT
, 0.
*CLOAD
…
*NODE PRINT, NSET=NR1, TOTALS=ONLY
RF
*CONTACT PRINT, SLAVE=C1S, MASTER=C1M
CF
*CONTACT FILE
CSTR, CDIS
*EL FILE
S, NOE
*NODE FILE
U
*END STEP
```

(K here is 10 × 69,000 MPa / 0.5 mm for aluminium at a 0.5 mm slave element.)

**Log reader.** `log.ts` grows a contact reader: per increment, its step time, iterations,
cut-backs and the number of contact elements per iteration (ccx prints it for each iteration in
which contact was established anew, §6.7.6). Progress reaches clients as
`run.progress {stage: "solve", withinStage: stepTime}` so the run area shows "increment 6, 80%
of the load".

**Determinism.** After divergence, face-to-face penalty contact removes "a percentage of the
contacts … in an aleatoric way" (§6.10.2): `gencontelem_f2f.f` calls `random_number` and drops a
contact element when the draw exceeds 1 − alea (default 0.1). ccx never calls `random_seed`, and
gfortran 7 and later then seed from the operating system, so after a divergence two runs of the
same deck can differ (checked with the same compiler family: an unseeded `random_number` printed
different values on two runs). Spike `contact-determinism` found two runs byte-identical, apart
from the `.frd`'s date and time lines, but none of its runs diverged, so it could not reach that
branch. **The deck therefore always writes**

```text
*CONTROLS, PARAMETERS=CONTACT
, 0.
```

(delcon left at its default, alea = 0: no random removal; ccx echoes "alea = 0.0" in the log, and
the spike's runs with it are identical too). The spike also found that 1 and 4 threads differ in
round-off digits (about 1e-11 on values near 1, both builds), so "the same setup gives the same
number" holds to round-off across machines with different core counts, not byte for byte; the
benchmarks hold the answers to their tolerance either way.

## 7. Results and verdict

The `contact` quality check, from the log and the `.dat`:

| Check part                   | Pass                                                                            | Warn                                                             | Fail (refused, no numbers)                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Increments converged         | the step reached time 1                                                         | more than 5 cut-backs                                            | the step stopped: `ContactNotConverged` with a fix chosen from what the log shows (body never touched: "starts 0.4 mm away"; diverging with oscillating contact count: "refine the jaw's tip"; slipping: `ContactSlips`) |
| Overlap                      | ≤ 0.1% of the local element size                                                | ≤ 1%                                                             | > 1% after one automatic re-solve with K × 10 (`increments.penaltyRaised`); a soft penalty converges to a wrong answer, so it is never shown                                                                             |
| Chatter                      | the contact-element count is steady over the last increment's last 3 iterations | it flips in the last increment; the pair is named in place words | –                                                                                                                                                                                                                        |
| Body balance (`bodyBalance`) | every body balances within 0.1%, with each pair's CF counted on both bodies     | ≤ 1%                                                             | > 1%                                                                                                                                                                                                                     |
| Stabilisation                | no stabilising springs, or they carry ≤ 0.1% of the load                        | –                                                                | > 0.1%: "The block is held only by the stabilising springs Loadpath added; contact does not hold it." (`ContactSlips` when friction should)                                                                              |

- The existing global equilibrium check runs unchanged on the converged state: contact forces
  are internal and cancel.
- **Singularity re-solve** covers contact edges: the boundary of the contact area of a flat
  punch is singular like a support edge (Johnson, _Contact Mechanics_, 1985, the rigid flat
  punch, doi:10.1017/CBO9781139171731). `singularity.ts` adds the edge of the final contact area
  to the boundary set; a peak there that grows on refinement is excluded with "the edge of a
  contact patch". The re-solve reuses the converged contact state's increments.
- **Verdict.** Unchanged outcomes; the detail names the contact pair when the weakest spot is on
  a contact face ("Weakest where the jaw bears on the block."). Notes: "Contact between the jaw
  and the block carries 1.2 kN over 18 mm²." A frictionless pair whose bodies are held only by
  friction is refused before the run by the rigid-body check (supports plus contact normals).
- **Not trusted reasons** in words: "Not trusted: contact did not converge", "the jaw sinks
  into the block by 2% of an element even with a stiffer contact", "the block balances only to
  1.8%". Every one carries a fix.

## 8. UI

- Contact panel: Contact card ("Can push, can't pull, may slide"), friction field (empty means
  frictionless; the placeholder says so), the slave choice never shown.
- Run area: "Increment 6 · 80% of the load" in the stage line (loading.dev Steps, DESIGN).
- Results tree: Contact pressure plot under Results when the study has contact. Its legend
  states "On the faces in contact; other faces grey".
- Viewport: the contact pressure plot ghosts every body but the slave faces' bodies; contact
  regions that slide are outlined (a dashed outline, not a colour, so it reads without hue).
- Verdict details: a Connections table (pair, normal force, shear force, area, peak pressure),
  numbers right-aligned, no repeated cells (DESIGN tables).

## 9. Verification

| Case                     | Setup                                                                                                                                                                                                   | Reference                                                                                                                                                                                                                                            | Tolerance           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `hertz-sphere-flat`      | Quarter model: steel hemisphere R = 20 mm on a steel block 40 × 40 × 20, sliding supports on both symmetry planes, block base fixed, 1 kN (250 N on the quarter) on the sphere's flat top, frictionless | Hertz (Johnson 1985, ch. 4, sphere on a half-space): contact radius a = (3FR / 4E\*)^(1/3), peak pressure p₀ = 3F / (2πa²), approach δ = a²/R, with 1/E\* = 2(1 − ν²)/E. Check the equation numbers against the book before publishing (PARITY rule) | a 5%, p₀ 10%, δ 5%  |
| `block-friction-hold`    | Block clamped onto a fixed base by 1 kN normal, 150 N tangential, μ = 0.2                                                                                                                               | Statics: shear CFS = 150 N, normal CFN = 1 kN; no sliding (150 < μN = 200)                                                                                                                                                                           | 0.5%; exact outcome |
| `block-friction-slip`    | Same with 250 N tangential                                                                                                                                                                              | μN = 200 N < 250 N: the block slides away; the run is refused with `ContactSlips`                                                                                                                                                                    | exact outcome       |
| `block-on-block-balance` | `stacked-blocks` with contact, upper block loaded down, both bodies' balance                                                                                                                            | Statics: CFN equals the load; each body balances                                                                                                                                                                                                     | 0.1%                |
| `flat-punch-edge`        | Rigid-ish flat punch on a block                                                                                                                                                                         | The contact edge is classified singular (excluded with reason), the trusted peak converges                                                                                                                                                           | exact outcome       |

NAFEMS contact benchmarks (the Hertz and punch problems in NAFEMS's contact set) would add a
tier 2 row, subject to the PRD's open licensing question.

## 10. Tests and the guard

- Solver (`packages/solver-calculix/test/contact.test.ts`): deck text; K from E and h; μ = 0
  writes no `*FRICTION`; never `HARD`; contact log parsing on recorded ccx logs (converged, cut
  back, diverged, oscillating count); `CF` parsing.
- Server (`apps/server/test/contact.test.ts`): overlap > 1% triggers exactly one stiffened
  re-solve; > 1% after it refuses; stabilisation carrying load refuses; chatter warns; body
  balance uses CF.
- Determinism: the same contact study run twice gives identical summary numbers; every contact
  deck carries `*CONTROLS, PARAMETERS=CONTACT` with alea = 0 (a deck test); the spikes stay in
  `benchmarks/test/spikes-assemblies.test.ts`.
- Evals: `evals/tasks/clamp-contact.json` (the agent confirms contact with friction and reports
  the jaw force), `evals/tasks/contact-refused.json` (a jaw 0.4 mm away: the agent reports the
  refusal and the fix, not numbers).
- **Guard (the bug class: a converged but wrong contact answer).** The static summary builder
  takes a `ContactOutcome` that can only be made by `judgeContact` (a branded type in
  `apps/server/src/pipeline/contact-checks.ts`), so contact numbers cannot reach a summary
  without the overlap, chatter, balance and stabilisation judgements. A deck test fails if any
  `*SURFACE BEHAVIOR` slope is not computed by `penaltySlope(E, h)`.

## 11. Files touched and owned

Owns: `packages/solver-calculix/src/contact.ts` (new), contact lines in `deck.ts` and
`steps.ts`, the contact reader in `log.ts`, CF/CSTR/CDIS in `readers.ts`, `types.ts`
(`ContactPair`); `apps/server/src/pipeline/contact-checks.ts` (new), the contact mapping in
`request.ts`, `summary.ts` (contact check, interfaces fields), `singularity.ts` (contact
edges), `fields.ts` (contact pressure); `packages/viewport/src/fields.ts` (one row, after the
name check); contracts `results.ts` (fields above); the Contact card and pressure plot in
`apps/web`; the benchmark cases; the evals.

## 12. Dependencies and effort

Depends on 00 (spikes `s2s-c3d10`, `contact-determinism`, `hard-is-linear`, `mortar-c3d10`: all
ran, results above), 02, 04. Parallel
with 08 and 10. Blocks 06 and 09. Effort **L**.

## 13. Open questions

- Default friction for a confirmed contact: frictionless (this plan; conservative for sliding,
  not always for stress) or μ = 0.2 with a note?
- Should a contact study's run-time estimate gate on the machine (a warning above a few minutes),
  given each increment is a full factorisation?
- Contact pressure plot name: confirm a public source for the convention before adding it to
  `fields.ts`.
