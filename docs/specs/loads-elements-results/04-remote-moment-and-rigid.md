# 04 · Remote load with a moment, rigid or deformable; remote displacement (LD-7, LD-8)

Refines PARITY LD-7 and LD-8 (W4-loads; A-remote in `docs/QUALITY-PLAN.md`). Effort **M**.
Lane: loads. 05 (remote mass) builds on this spec's rigid connection.

## 1. Goal and user story

- **Maya** models a motor bracket without the motor. The motor's centre of mass is 80 mm off the
  mounting face; she adds a remote load there: 120 N down and a 6 N·m moment about the shaft, and
  chooses Rigid because the motor flange is far stiffer than her bracket.
- **Priya** imposes a known end rotation of 0.5° on a stub through a rigid end plate to reproduce
  a test fixture (remote displacement).
- **An agent** turns a SolidCraft motion study's interface wrench into
  `{"cmd": "load.add", "kind": "remote", "target": "face.+X", "point": [0, 0, 80],
"value": "120 N", "direction": "-Z", "moment": "6 N*m", "momentAxis": {"along": "hole3"},
"behaviour": "rigid"}` (this is what WB-motion needs).

## 2. Legacy vs Loadpath route

Legacy: a remote load dialog with a coordinate-system picker, separate X/Y/Z force and moment
boxes in that system, a "rigid / distributed" switch whose consequences are explained nowhere, and
a remote displacement that silently over-stiffens the faces.

Loadpath:

- **Point and directions from the part**: `point` accepts a point or a spot on the part (`{"at":
"hole3"}`: the axis point of a hole at the face, or a face's centroid); the force direction and
  the moment axis take `DirectionSchema`, so "about the shaft" is `{"along": "hole3"}`.
- **The behaviour is explained where it is chosen** and in the report: "Rigid: the faces stay
  flat and move as one (a stiff flange bolted on). Deformable: the faces carry the load but are
  free to deform (a soft or thin attachment)." Default stays deformable, today's behaviour.
- **A rigid connection stiffens the part, and the verdict says where.** A stress peak on the
  boundary of rigid faces is the same kind of artefact as a fixed-support edge; the singularity
  check already treats support and load boundaries this way, and rigid remote faces join that
  list.
- **Rigid means a linear spider Loadpath writes**, the same one connectors use (assemblies 07),
  so a remote load and a bolt end behave identically.
- **Remote displacement is a fixture, not a load**: it holds the part (it counts in the
  rigid-body check) and has a reaction (01). It is `support.add kind: "remote"`.

## 3. Contracts

`contracts/src/commands/loads/remote.ts` (existing kind, extended; old JSON still decodes):

```ts
const RemotePointSchema = Schema.Union([
  Vec3Schema,
  Schema.Struct({ at: SelectorSchema }), // a hole's axis point on its face, or faces' centroid
]).annotate({ identifier: "RemotePoint" })

export const RemoteLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("remote"),
  target: supportOrLoadTarget("Faces the remote load is transferred through."),
  point: RemotePointSchema,
  value: Schema.optionalKey(ForceOrMassSchema), // was required; now force or moment or both
  direction: Schema.optionalKey(DirectionSchema), // required with value
  moment: Schema.optionalKey(MomentSchema),
  momentAxis: Schema.optionalKey(DirectionSchema), // required with moment
  behaviour: Schema.optionalKey(Schema.Literals(["deformable", "rigid"])), // default "deformable"
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (c) =>
      c.value !== undefined ||
      c.moment !== undefined ||
      "A remote load needs a force (value and direction), a moment (moment and momentAxis), or both.",
  ),
  Schema.makeFilter(
    (c) =>
      (c.value === undefined) === (c.direction === undefined) ||
      'Give "value" and "direction" together.',
  ),
  Schema.makeFilter(
    (c) =>
      (c.moment === undefined) === (c.momentAxis === undefined) ||
      'Give "moment" and "momentAxis" together.',
  ),
)
```

`contracts/src/commands/supports/remote.ts` (new kind):

```ts
const Hold = Schema.Union([Schema.Literals(["fixed", "free"]), DisplacementSchema]) // "-0.2 mm"
const Turn = Schema.Union([Schema.Literals(["fixed", "free"]), RotationSchema]) // "0.5 deg"

export const RemoteSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("remote"),
  target: supportOrLoadTarget("Faces joined to the point."),
  point: RemotePointSchema,
  x: Schema.optionalKey(Hold),
  y: Schema.optionalKey(Hold),
  z: Schema.optionalKey(Hold),
  rx: Schema.optionalKey(Turn),
  ry: Schema.optionalKey(Turn),
  rz: Schema.optionalKey(Turn),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (c) =>
      [c.x, c.y, c.z, c.rx, c.ry, c.rz].some((h) => h !== undefined && h !== "free") ||
      "Hold or move at least one direction of the point.",
  ),
)
```

An absent component is free. Components are in the global frame (a rotated frame is open
question 2). The remote support is always rigid (see 6 for why a deformable one is not offered).
Errors: `RemoteNoRotation` when the faces' nodes lie on one line and a moment or rotation is
asked (today's refusal, now a named code).

`expect` gains `"remote"` loads (force and moment compared as parsed values).

## 4. Study file changes

Additive. Old remote items (force only, no behaviour) read as deformable, as now.

## 5. Mesher

None.

## 6. Solver deck

**Deformable load** (unchanged path, plus moment): consistent nodal forces of a distributing
coupling, computed in `loads.ts` and written as `*CLOAD` (RESULTS-METHOD, "Remote load").

**Rigid load and rigid support**: a **linear rigid spider** written by Loadpath as `*EQUATION`
cards, the shared writer `solver-calculix/src/connectors/spider.ts` from
`docs/specs/assemblies/07-springs-and-rigid-links.md` (interface I6 in that folder's README;
whichever spec lands first creates it). For each face node i and each direction:
uᵢ = u_R + θ_R × (xᵢ − x_R), with R a reference node at `point` and Θ a plain node whose three
translations carry θ_R. Both come from the one extra-node allocator (`connectors/nodes.ts`, the
same allocator as 00 §3.8's `NodeIds`).

Why not ccx's own `*RIGID BODY` (reader `rigidbodys.f`) or `*COUPLING` with `*KINEMATIC`: they are
nonlinear MPCs with internal rotation nodes (assemblies 07 §2), while a linear static model only
needs the small-displacement relation, which plain equations give exactly, deterministically, and
visibly to the rigid-body rank check (`kinematics.ts` reads the same rows).

```
*NODE
304539, 0., 0., 80.            ** load-5/R
304540, 0., 0., 0.             ** load-5/Θ (its translations are R's rotations)
*EQUATION
3
1207, 1, 1., 304539, 1, -1., 304540, 3, 80.
…                              ** one row per face node per direction
*STEP
*STATIC, SOLVER=PASTIX
*CLOAD
304539, 3, -1.20000000000e+02        ** force on R
304540, 3,  6.00000000000e+03        ** moment (N·mm) about Z, on Θ's z translation
*NODE PRINT, NSET=load-5_R, TOTALS=NO
U
*END STEP
```

(Node 1207 sits at (12.5, 80, 80), so d = xᵢ − x_R = (12.5, 80, 0); the x row is
u₁ − u_R1 − (θ₂ d_z − θ₃ d_y) = u₁ − u_R1 + 80 θ₃ = 0. The writer drops zero terms and puts the
face node's dof first, so ccx eliminates it.) Remote displacement: valued `*BOUNDARY` on R and Θ inside the
step (`304539, 1, 1, 0.` holds x; `304540, 2, 2, 8.72664625997e-03` turns 0.5° about y).

**Deformable support: not offered, honestly.** ccx's `*COUPLING` with `*DISTRIBUTING` leaves the
reference node's displacement at zero ("no kinematic relations are created between the reference
node and the coupling surface", CalculiX manual §7.41, as quoted in assemblies 07), so it cannot be
moved; `*DISTRIBUTING COUPLING` moves its node in translation only and the manual advises no more
than about 50 nodes (§7.42) because each direction is one dense equation. Stand-in: the rigid
support, with the stiffening said in the panel and caught by the singularity check (7). A
flexible support (RBE3-like, Loadpath-written weighted-average equations with a sparse
formulation) is open question 3.

Equilibrium: R's and Θ's applied `*CLOAD`s are counted as applied loads at `point`
(moment included about the mesh centroid), and its `RF` as a reaction; `nodalLoads` and
`nodalReactions` include the extra nodes so the existing force-and-moment balance holds unchanged.

## 7. Results, verdict and trust impact

- Rigid faces' boundary edges join the singularity check's "support or load boundary" list
  (`singularity.ts`), so an artefact at the rigid patch's rim is hatched with the advice
  "A rigid connection makes this edge stiffer than the real part; switch it to deformable to see
  the difference."
- The reference node's displacement and rotation are reported per item (`results.summary`
  `remotes[]: {itemId, at, displacement, rotation}`) so an agent can check a fixture's motion.
- Remote displacement's reaction appears in `reactions` with its moment (01).

## 8. UI

LoadPanel `remote` fields: Faces, Point (pick on the part, or type x y z), Force + Direction,
Moment + About (axis), Behaviour (two-option segmented control with the one-line explanation
under it). FixturePanel `remote`: Faces, Point, a 6-row grid X Y Z / about X Y Z, each "Free",
"Fixed" or a value. Glyph: a dashed spider from the point to the faces' centroid; rigid draws
solid spokes; the moment as a ring arrow at the point.

## 9. Verification

- **`curved-beam-end-moment`**: a quarter-ring curved bar, inner radius a, outer b, one end fixed,
  a pure moment at the other through a rigid end. Circumferential stress at the inner fibre against
  Golovin's (Winkler-Bach) solution, Timoshenko and Goodier, _Theory of Elasticity_, 3rd ed., §29
  (pure bending of curved bars); ±5 %.
- **`cantilever-rigid-end-moment`**: square cantilever, rigid end plate, moment M: tip rotation
  θ = ML/(EI), tip deflection ML²/(2EI) (Timoshenko and Gere, _Mechanics of Materials_); ±2 %.
- **`cantilever-imposed-rotation`**: the same bar with a remote support turning the end by θ₀:
  with the end's translations free, the bar bends under a uniform moment M = EIθ₀/L, so the
  root reaction moment (01) is EIθ₀/L within 2 %.
- Deformable versus rigid on `cantilever-end-load`: both give the beam-theory tip deflection away
  from the loaded end within 2 % (Saint-Venant); the rigid one's end-face stress differs.

## 10. Tests

- `contracts/test/commands/remote.test.ts`: the three filters; old JSON decodes.
- `solver-calculix/test/parts/remote-rigid.test.ts`: a one-element deck with the spider solves; a
  rigid-body motion of R and Θ moves every face node exactly; equilibrium passes with a moment.
- `study/test/kinds/remote-support.test.ts`: kinematic rows (a rigid remote support fixed in all
  six holds the part alone; with rz free, the rank check names "turn about Z").
- Server: the four cases above; `apps/server/test/run-check-agree.test.ts` gains
  `RemoteNoRotation`.

## 11. Files touched and owned

Per-kind files for load `remote` and support `remote`; `solver-calculix/src/connectors/spider.ts`
and `nodes.ts` **only if** assemblies 07 has not created them (otherwise read-only use); the `remotes[]` summary row in
`contracts/src/results.ts` (sequence after 01; same file, so not in parallel with 01);
`singularity.ts` boundary list (one function, `loadBoundaries`, extended).

## 12. Dependencies and effort

After 00 and 01. **M** (the deck parts are small, reusing the shared spider; most of the work is the panel).

## 13. Open questions

1. Default behaviour of a remote load: keep deformable (today's), or rigid (what most legacy users
   expect)? Proposed: keep deformable; it never stiffens the part silently.
2. Components in a frame other than global (a hole's cylindrical frame, a face's frame) for the
   remote support: worth it now, or wait for a request?
3. A flexible (deformable) remote support, Loadpath-written as weighted-average equations: build
   it with the assemblies folder's flexible connector ends if that is chosen there, or not at all?
