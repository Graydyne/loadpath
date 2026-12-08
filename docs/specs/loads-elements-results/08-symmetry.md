# 08 · A real symmetry fixture, found and offered (FX-4)

Refines PARITY FX-4 (W4-fixtures). Today `sliding` on a flat face is the same equations; this
spec adds the check that makes it a symmetry condition, and finds the plane. Effort **S/M**
(S for the fixture and check; the "solve half" offer is phase 2, **M**). Lane: fixtures, after 06.

## 1. Goal and user story

- **Maya** has modelled half of a symmetric bracket to save time. She picks the cut face and
  chooses Symmetry. If the face is not flat, or the part continues on both sides of that plane,
  Loadpath says so before solving.
- **Dev** imports a whole symmetric part. Loadpath notices it is mirror-symmetric about a plane,
  and the loads are too, and offers: "This part and its loads are symmetric about the XZ plane;
  solving half takes about 40 % of the time."
- **An agent** sends `{"cmd": "support.add", "kind": "symmetry", "target": "face.-Y"}`; the
  reply names the plane it found ("y = 0").

## 2. Legacy vs Loadpath route

Legacy: the user builds the half model in CAD, then applies a "symmetry" fixture that is often a
roller with a different icon; nothing checks the plane is a plane of the part, or that the loads
are symmetric, and a load on the cut face is silently halved or not.

Loadpath:

- **The fixture checks the geometry it holds.** The target faces must be planar and coplanar
  (`SymmetryNotPlanar`), and all of the part must lie on one side of that plane
  (`SymmetryNotOnBoundary`: "Part of the bracket is on both sides of this plane, so it cannot be
  a symmetry cut."). The faces must be the whole cut: any other part face lying in the plane but
  left out is named (`SymmetryMissesPart`: "The rib's face also lies on the cut but is not held.").
- **Loads on the cut.** A force or pressure on faces in the symmetry plane is ambiguous (whole or
  half?). The check warns and says which: the load is applied as given, to this half.
- **Found, not typed.** `geometry_query` and `study.check` report candidate symmetry planes of
  the whole part (phase 2): for each principal plane through the centre of mass, Loadpath mirrors
  the part with Gmsh's OCC kernel and compares (see 5). Loads are checked for mirror symmetry
  about the same plane. The offer is a suggestion with the time saving, never automatic.
- **Shells and beams (11 to 14) need rotations held too.** A symmetry plane on a shell edge must
  hold the in-plane rotations as well; that is done in 11's shell edge writer, not here.

## 3. Contracts

`contracts/src/commands/supports/symmetry.ts`:

```ts
export const SymmetrySupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("symmetry"),
  target: supportOrLoadTarget("Flat faces where the model was cut in half."),
  name: OptionalName,
})
```

Phase 2 adds to the geometry index (`contracts/src/geometry.ts`, `GeometryIndex`):

```ts
symmetry: Schema.optionalKey(
  Schema.Array(
    Schema.Struct({
      normal: Vec3Schema,
      at: Vec3Schema, // plane: n·x = n·at
      mismatch: Schema.Finite, // symmetric-difference volume / part volume
    }),
  ),
)
```

and a `study.check` suggestion problem `SymmetryAvailable` (info severity) when loads are also
symmetric. The "solve half" action itself is open question 1.

## 4. Study file changes

Additive (phase 1). Phase 2's half model would be a stored geometry operation and need a file
version bump; deferred with the open question.

## 5. Mesher

Phase 1: none (the check runs on the B-rep faces and the mesh nodes: signed distance of every
node to the plane ≥ −1e-6·diag).

Phase 2 (in `mesher-gmsh/python/symmetry.py`, a new script): for each of the three principal
planes through the centre of mass (`gmsh.model.occ.getCenterOfMass`, `getMatrixOfInertia`,
eigenvectors; Gmsh API since 4.3), `occ.copy` the volume, `occ.mirror` it about the plane,
`occ.intersect` with the original, and compare `occ.getMass` of the intersection with the
original's. Mismatch ≤ 1e-4 means symmetric. Cost: three boolean operations, well under a second
on typical parts; skipped above 2,000 faces.

## 6. Solver deck

The same homogeneous constraint as `sliding` (06's `normal` frame, `n·u = 0`, as `*BOUNDARY`
when n is a global axis). No new keyword. On shells (11): also hold the two rotations about axes
in the plane (`*BOUNDARY` dofs 4–6 of the expanded shell nodes are rotations, manual §6.2.x on
shell elements and knots).

## 7. Results, verdict and trust impact

- The summary says the model is half of a symmetric part, and reactions on the symmetry faces
  are listed but excluded from "how the part is held" text (they are internal forces).
- The report's model section states the symmetry plane and that results are mirrored for the
  view.
- Display: the viewport may mirror the result across the plane (a toggle, off by default) so
  the whole part is seen; probes on the mirrored half read the mirrored node.

## 8. UI

FixturePanel: Symmetry, with the target faces and one line saying the plane ("The plane y = 0").
Errors show inline under the faces field. Glyph: a translucent plane patch slightly larger than
the faces with short hatch marks on the material side.

## 9. Verification

- **`plate-hole-quarter`**: a quarter of the existing `plate-hole-kt` geometry with two symmetry
  fixtures: Kt and peak stress equal the full model within 1 %.
- **`rotating-disc-solid`** (03) uses two symmetry planes.
- Phase 2: the L-bracket (not symmetric) gives no plane; `plate-hole-kt` gives two planes.

## 10. Tests

- `study/test/kinds/symmetry.test.ts`: `SymmetryNotPlanar` (two faces at an angle),
  `SymmetryNotOnBoundary` (a mid-plane through the part), `SymmetryMissesPart` (a coplanar face
  left out), and a pass.
- Server: the quarter-plate case; the reactions text leaves out symmetry faces.
- Phase 2: `mesher-gmsh/test/symmetry.test.ts` on three fixtures.

## 11. Files touched and owned

Per-kind files for `symmetry`; `mesher-gmsh/python/symmetry.py` and its TS wrapper (phase 2);
the `symmetry` field of `GeometryIndex` (phase 2, a one-field change to `geometry.ts`; run it
after any lane that edits `geometry.ts`, see README).

## 12. Dependencies and effort

After 06. Phase 1 **S**; phase 2 **M**.

## 13. Open questions

1. "Solve half" as an action: Loadpath would cut the part at the plane, keep the loads on one
   side and halve loads on the plane. That changes the geometry the person sees and makes a
   stored derived geometry. Worth it, or keep phase 2 as a suggestion that tells the person how
   to cut the part in CAD?
2. Mirror the result in the viewport by default for half models?
