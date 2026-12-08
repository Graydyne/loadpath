# 01 · Reaction moments per fixture (RS-9)

Refines PARITY RS-9 (A-moments in `docs/exemplars/ansys-mechanical.md`). Effort **S**.
Lane: loads (first in the lane; 02, 04 and 10 use it in their acceptance tests).

## 1. Goal and user story

- **Maya** holds a shaft by one end and twists the other. The reactions table shows the fixed
  end's force (about zero) and its moment (the torque), so she can see the load path closes.
- **An agent** calls `results_summary` and reads `reactions[].moment` and `reactions[].about`
  for each fixture, in N·mm with the point it was taken about, and checks it against its own
  hand calculation of F·L.

## 2. Legacy vs Loadpath route

Legacy: the user opens a reaction-force tool, picks the fixture, chooses "moment", then types or
picks a coordinate system for the moment centre; the default is often the global origin, which
gives a moment that means nothing to the user.

Loadpath: every fixture's moment is taken about **its own faces' area centroid** (the point a
person would draw the reaction at), reported with that point, and said in words ("12.0 N·m about
the left hole's centre, mostly about Z"). An agent that wants another point gets it from the
same nodal data without a new command: `about` is in the reply, and `results.probe` is not
needed. The force-and-moment balance check (already in `equilibrium.ts`) becomes visible per
fixture instead of only as one residual.

## 3. Contracts

`packages/contracts/src/results.ts`, the static summary's reaction row:

```ts
export const ReactionSchema = Schema.Struct({
  itemId: Schema.String,
  name: Schema.String,
  force: Vec3Schema, // N (unchanged)
  magnitude: Schema.Finite, // N (unchanged)
  moment: Vec3Schema, // N·mm, about `about`
  momentMagnitude: Schema.Finite,
  about: Vec3Schema, // mm: area centroid of the fixture's faces (reference node for 04's remote support)
})
```

No new command. `results.list` gains no column. MCP: `results_summary` text adds one clause per
row ("moment 12.0 N·m"); no definition change.

## 4. Study file changes

None (results are not stored).

## 5. Mesher

None.

## 6. Solver deck

Nothing new: `nodalReactions` (already read from `*NODE PRINT … RF`, corrected for loads on
supported nodes) gives M = Σ (xᵢ − c) × Rᵢ over each support's reaction nodes. Supports whose
reaction acts at a reference node (spec 04's remote support) report R's `RF` as the force and
Θ's `RF` as the moment (Θ is a plain node whose translations carry the rotations, so ccx prints
its reaction moment as `RF` on dofs 1–3), about R.

## 7. Results, verdict and trust impact

The verdict is unchanged. The `equilibrium` check's message names the moment residual when it is
the larger ("moment balance 0.02%"). Report: the reactions table gains Moment and About columns.

## 8. UI

The reactions table (behind "Trusted ▸" on the verdict card) gains a Moment column, right-aligned,
tabular numerals, the unit in the header ("Moment (N·m)"); hover a row to see the point drawn as a
small cross on the part. No new panel.

## 9. Verification

- `cantilever-end-load`: root moment = F·L within 0.5 % (statics).
- `torsion-shaft`: root moment about the axis = 100 N·m within 0.5 %, force ≈ 0 (< 0.1 % of F·R).
  Both are probes on existing cases, added to `benchmarks/cases/<id>/case.json` as extra quantities.

## 10. Tests

- `apps/server/test/reaction-moments.test.ts`: the two cases above through `study.run`; a
  hand-built three-node reaction set with known moment.
- `packages/contracts/test/results.test.ts`: the schema rejects a row without `about`.
- Guard: `human-text.test.ts` already covers the new clause.

## 11. Files touched and owned

`packages/contracts/src/results.ts` (reaction row only), `apps/server/src/pipeline/summary.ts`
(reaction rows), `packages/text/src` reactions line, `packages/report` reactions table,
`apps/web` reactions table component.

## 12. Dependencies and effort

After 00. **S**.

## 13. Open questions

None.
