# 04 · Free pairs: bodies that touch but are not joined

PARITY row: **CN-3** ("allow penetration"). PRD: H5. Wave 2, W2-bodies (unzipping half). The
node unzipping built here is also what spec 05 contact and spec 06 shrink fit stand on.

## 1. Goal and user story

- **Maya** models a shelf resting on two brackets. The shelf is held by its own supports; the
  brackets should not share load with it through the faces that merely touch. She sets the pair
  to Free. After the run the quality list says "The shelf and the left bracket move into each
  other by 0.04 mm at the front edge: they would touch, so contact would carry load there," with
  a Change to contact action.
- **The agent** sends `contact.set {kind: "free", between: [...]}`; if the summary reports
  overlap after loading, it says so to the user and proposes contact rather than reporting the
  free-pair numbers as final.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                        | Loadpath                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Allow penetration" means bodies can pass through each other and nothing reports it; users find out from a deformed plot, if they animate it. | Free pairs are solved as separate bodies, and afterwards Loadpath measures how far each pair moved into the other. A pair that interpenetrates is named in a warning with the depth and place, and its fix is contact.                                        |
| Separate meshes for free bodies change the mesh, sometimes the face ids, and break named selections.                                          | The mesh is built once, conformal, from the file alone (spec 01 invariant); free and contact interfaces are separated afterwards by duplicating the nodes on them ("unzipping"). Face ids, named sets and re-matching never change with a connection setting. |

Unzipping a conformal mesh also gives node-to-node matching faces, which is the best starting
point for contact (spec 05): the slave and master meshes coincide exactly.

## 3. Contracts

No new command (`contact.set {kind: "free"}`, spec 00). New problem: none. The quality check
`bodyBalance` carries the overlap warning as its own message (no new check id): a warning, not
a failure, because free is what the person asked for.

`ResultSummary.static` adds `interfaces: { between: [string, string]; kind: ContactKind;
overlap: { depth: number; at: Vec3; region: string } | null }[]` (contact and shrink fit fill
more fields in specs 05 and 06).

## 4. Study model and file format

None.

## 5. Mesher: unzipping

`packages/mesher-gmsh/src/unzip.ts` (TypeScript, on the `VolumeMesh` the helper returned, so
the Python helper and `mesh.bin` stay the same and the mesh cache keeps working: unzipping is a
deterministic function of the cached mesh and the connection set):

```ts
/**
 * Duplicate the nodes of the given interfaces so each side has its own. A node is shared by the
 * elements of several bodies; bodies whose interface at that node is bonded are grouped, and
 * each group gets one copy. Returns the new mesh and, per interface, the node pairs (a, b) that
 * started as one node.
 */
export const unzip = (mesh: VolumeMesh, separate: ReadonlySet<FaceId>): {
  readonly mesh: VolumeMesh
  readonly pairs: Readonly<Record<FaceId, readonly (readonly [number, number])[]>>
}
```

Algorithm: for each node on a face in `separate`, collect the bodies of its incident elements;
union bodies whose shared faces at that node are not all in `separate` (a node where three
bodies meet with one pair free and two bonded stays one copy for the bonded two); give each
union group after the first a new node index at the same coordinates and renumber that group's
elements. `faceNodeSets` and `faceElementFaces` of every face are rewritten for the side that
owns them; `interfaceSides` keeps both sides with their own node ids. The skin gains both sides
of a separated interface (they are now outer surfaces of their bodies).

The rigid-body check (`kinematics.ts` support-rank per connected body) runs on the unzipped
connectivity, so a free body with no support is caught before ccx, as today.

## 6. Solver deck

Nothing written for a free pair: the unzipped mesh is the model. The deck is today's.

## 7. Results and verdict

- **Overlap after loading.** For each free interface, from the node pairs `unzip` returned:
  depth = −(u_b − u_a)·n over the pairs, with n the outward normal of side a at the pair. The
  largest positive depth is the overlap. Above 1% of the local element size it warns in
  `bodyBalance`'s message and in the verdict notes, with the place in words and the fix
  `contact.set {kind: "contact", between}`. Below that it is noise and is not reported. For a
  free interface that started apart (`parallelGap` set free), the pairs are the slave nodes and
  their closest master points from spec 03's projection.
- Results are drawn per body already (spec 01), so the two sides of a free interface show their
  own stresses.
- `appliedTotal`, reactions and equilibrium are unchanged; `bodyBalance` holds for each body with
  no interface forces.

## 8. UI

- Contact panel: Free card ("Touch but carry no load between them").
- After a run, an overlap warning draws the overlapping region on both bodies in the fail colour
  while its row is hovered, and the deformed view at true scale (×1) shows the overlap; the
  notes say "Shown at true scale so you can see the overlap."

## 9. Verification

| Case                  | Setup                                                                                                                                                 | Reference                                                                                                                                                                      | Tolerance                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `stacked-blocks-free` | `examples/stacked-blocks.step`, pair free, lower block fixed at its base, upper block fixed at its top face, 1 kN down on the upper block's side face | Statics: the lower block's reaction is 0; the upper block's equals the load; the upper block moves into the lower by more than 1% of an element and the warning names the pair | 0.1% of the load; exact outcome |
| `split-bar-free`      | `split-bar-bonded` with the pair free, each half held                                                                                                 | Each half carries only its own load (the right half's elongation equals `axialBarElongation` over half the length)                                                             | 2%                              |

## 10. Tests and the guard

- Mesher (`packages/mesher-gmsh/test/unzip.test.ts`): two blocks free → node count grows by the
  interface nodes, element connectivity of one body changes, the other's does not; three bodies
  meeting at an edge with one pair free and two bonded keep the edge nodes shared by the bonded
  two; unzipping nothing returns the same mesh object; `unzip` is deterministic.
- Server: overlap depth on `stacked-blocks-free`; the rigid-body check catches an unsupported free
  body before ccx (`run-check-agree.test.ts` case).
- **Guard (the bug class: connection settings changing face ids).** A test meshes an assembly,
  sets every pair free, and asserts that every `FaceId` in the import, the mesh and the study's
  targets is unchanged and that `meshKey` (the mesh cache key) is unchanged; only the unzip
  step's output differs. A lint-style source test forbids `contact` or `connector` settings
  from reaching `packages/mesher-gmsh/python` requests.

## 11. Files touched and owned

Owns: `packages/mesher-gmsh/src/unzip.ts` (new) and its export; the call site in
`apps/server/src/pipeline/run.ts` (one step between mesh and request, landed after spec 03's
`request.ts` change or merged as separate functions); overlap measurement in
`apps/server/src/pipeline/interfaces.ts` (new); the summary's `interfaces` field in contracts
`results.ts`; the Free card; the two benchmark cases.

## 12. Dependencies and effort

Depends on 00, 01, 02. Parallel with 03 and 07. Blocks 05 and 06. Effort **S**.

## 13. Open questions

- None.
