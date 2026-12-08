# 20 · Values along edges and curves, over faces and cuts, and CSV files

Refines PARITY's results rows for path plots, face statistics and export (W1-results remainder).
Today `results.list` takes a straight `path {from, to, points}`, `target` faces (one row per node)
or a plane `section`, and returns JSON or CSV text (≤ 501 points, ≤ 20,000 rows). Effort **M**.
Lane: results.

## 1. Goal and user story

- **Maya** wants the stress along the fillet edge of her bracket, not along a straight line
  through it. She right-clicks the edge, "Values along this edge", and gets a chart and a table.
- **Dev** wants the mean and peak stress on a bolt-hole face, and the force that passes through a
  cut across the arm: "What load goes through this section?"
- **Priya** saves the table as a CSV file for her report.
- **An agent** asks in one call: `{"cmd": "results.list", "path": {"along": "edge.fillet1"},
"points": 51}`; or `{"cmd": "results.list", "target": "hole1", "stats": true}`; or
  `{"cmd": "results.list", "section": {"through": "weakest", "normal": "+X"}, "stats": true}`
  and reads the resultant force and moment through the cut.

## 2. Legacy vs Loadpath route

Legacy: create a path from picked points or a sketch, choose the quantity, plot, export from the
plot window; face statistics live in a separate "list results" dialog; the force through a cut
needs a "free body" or "section" tool with its own coordinate system.

Loadpath: every one of these is `results.list` with a different place (a straight line, an
edge, a curve, faces, a cut) and an optional `stats`. A person reaches the same thing from the
right-click menu on what they are looking at. The force through a cut is computed by integrating
traction over the cut (see 6), and checked against the reactions on one side: it is a free-body
check the person can read.

## 3. Contracts

`contracts/src/commands/results/list.ts` (00 split):

```ts
export const ListPathSchema = Schema.Union([
  Schema.Struct({ from: Vec3Schema, to: Vec3Schema, points: Points }),     // today's
  Schema.Struct({ along: SelectorSchema, points: Points }),                // an edge chain or a member (15)
  Schema.Struct({ through: Schema.Array(Vec3Schema).check(Schema.isMinLength(2)), points: Points }), // a polyline
]).annotate({ identifier: "ListPath" })

// ResultsListSchema gains:
stats: Schema.optionalKey(Schema.Boolean.annotate({
  description: "Add min, max, area-weighted mean over the faces or cut; for a cut, also the force and moment through it.",
})),
```

`along` resolves to an ordered chain of edges (a fillet's edge loop, a hole's rim); a branching
selection is refused with `PathNotChain` ("these edges branch at …; pick one run"). Values on an
edge are at the surface, interpolated on the boundary face.

Reply `stats`:

```ts
export const ListStatsSchema = Schema.Struct({
  area: Schema.Finite, // mm²
  min: FieldValues,
  max: FieldValues,
  mean: FieldValues, // per requested field; mean area-weighted
  force: Schema.optionalKey(Vec3Schema), // cut only: N, through the cut, on the side the normal points away from
  moment: Schema.optionalKey(Vec3Schema), // N·mm about the cut's centroid
  centroid: Schema.optionalKey(Vec3Schema),
})
```

CSV files: no new command for agents (they have `format: "csv"` text). The desktop app's
ListDialog gets "Save as CSV…" (Electron save dialog; the file is written by the main process).
Row cap stays 20,000; above it the reply says how many rows were left out and suggests `stats`.

MCP: `results_list` description gains about 80 characters for `along` and `stats` (measure;
the results tools share the 30,000 total with 00's trimmed `study_apply`).

## 4. Study file changes

None.

## 5. Mesher

None. Edge chains come from the geometry index (edges, their faces and vertices).

## 6. Solver deck

None. All post-processing in `apps/server/src/results/`:

- Edge paths: sample points by arc length on the chain's OCC curves (the index stores a
  polyline per edge); locate each in a boundary face triangle of the result mesh and interpolate
  nodal values (the existing face-interpolation used by `target` lists).
- Face stats: area-weighted means with the face triangles' areas (6-node: 3-point rule).
- Cut force: traction t = σ·n on the cut polygons (the marching-tetrahedra cut in
  `viewport/section.ts`, moved to a shared package so the server computes the same polygons),
  integrated with nodal stresses interpolated to polygon vertices, F = ∫ t dA, M = ∫ (x − c) × t dA.
  Check: F must equal the sum of reactions and loads on one side within the equilibrium
  tolerance; if not (a cut through a stress singularity), the reply says the cut force is
  uncertain and why.

## 7. Results, verdict and trust impact

Rows keep their `trusted` flag. Stats say how many nodes were untrusted ("max is at an
untrusted node; the trusted max is 182 MPa"). The cut force check feeds no quality check (it is
a person's check), but its residual is in the reply.

## 8. UI

Right-click on an edge: "Values along this edge"; on faces: "Values on these faces"; on the
section cap: "Force through this cut". Each opens the existing ListDialog with a chart (one line
per field, distance along the path on the x axis), the table, a one-line stats sentence ("Mean
84 MPa, max 182 MPa at the fillet's end"), and Save as CSV…

## 9. Verification

- **`plate-hole-kt`**: stress along the hole's rim (an edge path): peak 3σ at 90° (Kirsch, via
  Peterson's Kt); ±5 %.
- **`cantilever-end-load`**: force through a cut at mid-length = the applied load, moment = P·L/2;
  ±0.5 %.
- **`tension-bar`**: mean stress on the end face = P/A; ±0.1 %.

## 10. Tests

- `contracts/test/commands/results-list.test.ts`: the three path forms; `PathNotChain`.
- `apps/server/test/results-list-paths.test.ts`: the three cases; row caps; CSV identical to JSON.
- `apps/web/test/agent-parity.test.ts`: each right-click item has its command.
- Desktop: Save as CSV writes the same text the command returns (driven with agent-desktop per
  AGENTS.md).

## 11. Files touched and owned

`contracts/src/commands/results/list.ts`, `apps/server/src/results/list*.ts`,
`packages/section` (new: the cut polygons shared by viewport and server), `ListDialog.tsx`,
the context menu entries, `apps/desktop` save handler, `mcp/src/tools/results.ts` (description).

## 12. Dependencies and effort

After 00 (the results file split). **M**.

## 13. Open questions

None.
