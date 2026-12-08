# 10 · Shells and beams found and offered, with the error stated (shared base for 11 to 15)

Refines PARITY SB-1, SB-2, SB-5 (the "how does a person get a shell or a beam" part, shared by
11 to 15). Effort **M**. Lane: elements (first in the lane).

## 1. Goal and user story

- **Maya** imports a 1.5 mm bent-sheet bracket. Before she sets anything, the setup tab says:
  "This is sheet metal, 1.5 mm thick. A shell model solves about 20× faster and is within about
  2 % of a solid model here, except right at the holes. Use shells?" She clicks Use shells.
- **Sam** imports a welded frame of 14 tubes. "These 14 tubes are straight members. A beam model
  gives forces and moments per member and solves in under a second; it does not show the stress
  in the welds. Use beams?"
- **An agent** calls `geometry_query` and reads `idealisation: [{as: "shell", thickness: 1.5,
error: …}]`, then sends `{"cmd": "body.idealise", "as": "shell"}`.

## 2. Legacy vs Loadpath route

Legacy: the user decides, in CAD, to extract a mid-surface or convert to weldment members, then
re-imports, assigns thickness or section per surface or member, and hopes the
shell-versus-solid error is small; nothing states it.

Loadpath:

- **Detect** (in the mesher's index, from the B-rep): sheet metal, thin walls, straight members.
- **Offer, with the trade-off in plain words and a number**: speed-up from element counts, and
  an error estimate from theory, both said in the offer. Never automatic: a solid model is never
  wrong for a part, only slower.
- **The setup does not change shape.** Supports and loads keep their face targets; each solid face
  maps to the shell surface or edge (or the beam end or member) it became, so the person does not
  re-pick anything. A face with no counterpart (an edge face of the sheet used as a load target)
  is named before the switch.
- **Check the result can be trusted**: the `idealisation` quality check (declared by 00) compares
  the shell or beam model's stiffness against a coarse solid solve of the same part, once, when the
  solid would mesh in under 10 s; it reports the difference in peak displacement.

## 3. Contracts

`contracts/src/geometry.ts`, in `GeometryIndex`:

```ts
export const IdealisationSchema = Schema.Struct({
  as: Schema.Literals(["shell", "beam"]),
  /** Shell: the sheet's thickness. Beam: none. */
  thickness: Schema.optionalKey(Schema.Finite),
  members: Schema.optionalKey(Schema.Int), // beams: how many
  speedup: Schema.Finite, // estimated solve-time ratio
  error: Schema.Struct({ stiffness: Schema.Finite, where: Schema.String }), // fraction, and where it is worse
  why: Schema.String, // "1.5 mm sheet, 120 mm across"
})
// GeometryIndex gains: idealisation: Schema.Array(IdealisationSchema)
```

New command, `contracts/src/commands/idealise.ts`:

```ts
export const BodyIdealiseSchema = Schema.Struct({
  cmd: Schema.Literal("body.idealise"),
  as: Schema.Literals(["solid", "shell", "beam"]),
}).annotate({
  description:
    "Model the part as a solid, as shells (thin walls) or as beams (straight members). Setup items follow.",
})
```

With several bodies (assemblies 01), `body.idealise` takes `body: <id>` and the idealisation is
stored per body; the key is optional so single-part studies stay one line. Errors: `ShellNotThin` (shell asked but no wall is thin:
"The thinnest wall is 12 mm against 60 mm across; a shell would be 6 % off. Keep it solid."),
`MidSurfaceFailed` (12), `BeamSectionInvalid` (14).

MCP: `body.idealise` is a setup command reached through `study_apply` (its name in the
command enum, about 15 characters, 00 §3.6); `geometry_query` gains no description text: `idealisation`
is in its reply.

## 4. Study file changes

The study stores `idealisation: "solid" | "shell" | "beam"` per body (default solid) and, for
shells and beams, the items of 11 to 14 (`shell` and `beam` item kinds). It joins the **v4**
bump that assemblies 01 owns (`file-v3.ts`, `migrateV3` are theirs; this spec adds a decode
member with the default), or bumps to v5 if v4 has shipped (open question 1).

## 5. Mesher

`mesher-gmsh/python/idealise.py`, run with the geometry index (no meshing):

**Sheet metal** (constant thickness t): every face is either a wall face or an edge face.
Wall faces come in twins: a plane and a parallel plane at distance t with opposite normals and
overlapping projections; a cylinder and a coaxial cylinder with radii differing by t; a cone and
an offset cone. Edge faces are no wider than t·1.05 in one direction. If ≥ 98 % of the area is
in twin pairs with one t (±2 %), the part is sheet metal with thickness t.

**Thin walls** (not constant): the mean thickness t̄ = 2V/A (V volume, A surface area, both from
`gmsh.model.occ.getMass` on the volume and its faces) against the span L = (A/2)^½. Reported, but
not offered for shells unless the sheet test passes, because 12's mid-surface needs twin faces.

**Straight members** (beams): a body whose faces are two parallel planar end faces and
side faces all parallel to the axis joining the end faces' centroids (planes with normals ⟂ axis,
cylinders with axes ∥ axis), with length ≥ 8 × the end face's larger dimension. Its section is
the end face (`getMass`, `getCenterOfMass`, `getMatrixOfInertia` on the 2D face, Gmsh since
4.3). One fused frame solid is not split into members: honest limit, said in `why` when the part
looks frame-like (many long prismatic regions) but fails the per-body test.

**Error estimate shown in the offer** (stiffness, away from holes and junctions):

- Shells: plate theory's error in bending deflection against 3D elasticity grows as (t/L)²
  (transverse shear and normal stress neglected); S8R includes transverse shear, so the
  estimate is ≈ 2(t/L)² for the part's smallest wall span L, plus local error within about one
  thickness of holes, bends and edges (said in `where`). At t/L = 0.1 this is ≈ 2 %.
- Beams: Euler–Bernoulli vs Timoshenko vs 3D differs by ≈ (d/L)² · E/G · k; U1 and B32R include
  shear, so the stated error is ≈ (d/L)² for d the section depth, plus "joints are rigid points:
  stress in welds and joints is not computed".
- Speed-up: estimated from element counts at the same mesh size (solid tets through t vs shell
  elements over the area; beam elements per member), against the measured rate in
  `benchmarks/runs/timings.json`.

These are estimates; the shell-vs-solid cases in 11 and 12 pin them down, and the `idealisation` check measures the real
difference per study.

## 6. Solver deck

Nothing here: 11 to 14 write the elements. `idealisation: "solid"` writes today's deck.

## 7. Results, verdict and trust impact

- Quality check `idealisation`: pass when the coarse-solid comparison is within 5 % on peak
  displacement; warn above 5 %; skipped (pass with "not compared: the solid model is too large")
  when the solid would not mesh in 10 s. The comparison solve runs in the background after the
  main result, like the singularity re-solve.
- The verdict says the model is shells or beams ("as 1.5 mm shells") in the intent line, and the
  report's model section states the error estimate.

## 8. UI

The offer is one row at the top of the setup list, shown once per import, with the sentence and
two buttons: Use shells (or beams) and Keep solid. After switching, the setup tab shows a
"Shells, 1.5 mm" row that opens 11's panel; switching back is the same row's menu. No modal.

## 9. Verification

- Detection: the L-bracket (solid, no offer); a bent-sheet bracket (sheet, t = 1.5 mm);
  a 6-member tube frame as a multi-body STEP (6 members); a thick block with a thin rib (thin
  walls reported, no shell offer).
- Error estimate: 11 and 12's shell-vs-solid cases pin the shell estimate within a factor of 2.

## 10. Tests

- `mesher-gmsh/test/idealise.test.ts` on the four fixtures above (new fixtures in
  `fixtures/steps/`, made with SolidCraft or OCC, never copied from vendor tutorials).
- `study/test/idealise.test.ts`: v3→v4 migration; face-target mapping report.
- `apps/web/test/agent-parity.test.ts`: the offer's two buttons are reachable as commands.

## 11. Files touched and owned

`mesher-gmsh/python/idealise.py` and wrapper, `contracts/src/commands/idealise.ts`,
`contracts/src/geometry.ts` (`idealisation` field), `study/src/idealise.ts`, the `idealisation` decode member in the v4 file schema, the setup-list row component.

## 12. Dependencies and effort

After 00. **M**. 11, 12 and 14 depend on it.

## 13. Open questions

1. Study file v4 is claimed by assemblies 01 (bodies); `idealisation` per body joins that v4 if
   it has not shipped, else this spec bumps to v5 (the rule both other folders' READMEs state as
   interface I3). Confirm shipping bodies, idealisation and thermal items in one v4 release.
2. Should the background coarse-solid comparison run by default (costs a solve) or only when the
   person or agent asks "check the shell model"?
