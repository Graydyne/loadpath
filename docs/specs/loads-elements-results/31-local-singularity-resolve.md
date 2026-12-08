# 31 · Check the peak locally instead of re-solving the whole part

Refines PARITY W1-speed and the singularity check (RESULTS-METHOD, "Singularity and
convergence"). Effort **L**. Lane: speed, after 30.

## 1. Goal and user story

- **Dev**'s L-bracket peak is at the inside corner fillet. Today Loadpath refines the hot spots to
  half size and solves the whole part again (84 s of the 132 s). After this, it cuts a small
  region around the fillet, meshes it finely, drives its boundary with the first solve's
  displacements, and solves only that: about 5 s, the same answer.
- **An agent** reads `timings.resolve.kind: "local"` and the same `convergence` block as before.

## 2. Legacy vs Loadpath route

Legacy: the user re-meshes with a finer local control and re-runs everything to see if the peak
moves, or builds a submodel by hand: a cut-boundary node set, a driving results file and a second
study, a workflow few attempt.

Loadpath does the submodel automatically, as part of the convergence check people already rely
on, and falls back to today's global re-solve whenever the local one is not valid.

## 3. Contracts

`StageTimings.resolve.kind` (30). `RegionSummary` (singularity regions) gains `checkedBy: "local"
| "global"`. No new commands. MCP: none.

## 4. Study file changes

None.

## 5. Mesher

`mesher-gmsh/python/submodel.py`:

- For each hot spot to check (up to 3, the existing selection in `singularity.ts`), a region:
  a ball of radius R = max(4 × the local feature size (fillet radius or hole radius), 6 × the
  current local element size) around the peak, intersected with the part with OCC
  (`occ.intersect` with `occ.addSphere`), so the cut boundary is a sphere surface inside the
  material plus the part's own faces.
- Mesh the region at half the current local size (the same refinement the global re-solve uses),
  same algorithm and options as `mesh_step.py` (Delaunay 3D, single thread).
- If the ball reaches a support face, a loaded face or a rigid remote patch (04), the region
  includes it and the item is applied in the submodel too (same per-kind parts, 00 §3.8). If it
  reaches more than two such faces, or the region would exceed 30 % of the part's volume, fall
  back to global.

## 6. Solver deck

CalculiX `*SUBMODEL` (reader in `calinput.f` line 1117, `submodels.f`; manual `*SUBMODEL`): the
cut-surface nodes are driven by the global model's displacements interpolated from its results
file, with `*BOUNDARY, SUBMODEL` in the step.

```
*NODE
…                                   ** submodel mesh
*ELEMENT, TYPE=C3D10, ELSET=EALL
…
*NSET, NSET=CUT
…                                   ** nodes on the sphere surface
*SUBMODEL, TYPE=NODE, INPUT=global.frd
CUT
*STEP
*STATIC, SOLVER=PASTIX
*BOUNDARY, SUBMODEL, STEP=1
CUT, 1, 3
*CLOAD                              ** any load on faces inside the region, as in the global deck
…
*NODE FILE
U
*EL FILE
S, NOE
*END STEP
```

The global run must keep its `.frd` (today the reader parses and deletes the work folder
after; the submodel step reads it first). `*SUBMODEL, TYPE=NODE` interpolates displacements
with the global element's shape functions at each cut node (manual); the cut nodes lie inside
the global mesh by construction.

Validity (Saint-Venant): the cut is far enough when the stress on the cut surface from the
submodel agrees with the global model's stress there within 10 %. Checked after the solve; if it
fails, the region radius doubles once, then falls back to global.

## 7. Results, verdict and trust impact

- The convergence comparison is unchanged in meaning: peak at size h (global) vs peak at h/2
  (local). RESULTS-METHOD gains a paragraph on the submodel and its validity check.
- When the local and global answers both exist (the fallback case after a failed local), the
  global one is used and the reason is in `timings.resolve`.
- Equilibrium of the submodel is checked against its own boundary reactions (the cut's
  reactions balance the loads inside): a failed check falls back to global.

## 8. UI

None new: the stage label from 30.

## 9. Verification

- For every existing benchmark with a singularity re-solve (L-bracket, `plate-hole-kt`,
  `fillet-shaft`), local and global re-solves agree on the converged peak within 2 % and both
  match the case's reference.
- Timing: the L-bracket 200k re-solve stage ≤ 15 s (30's budget), measured by 30's gate.
- A case where the hot spot touches a support (the bracket's fixed hole edge) falls back to
  global, and says so.

## 10. Tests

- `mesher-gmsh/test/submodel.test.ts`: region construction; size cap fallback.
- `solver-calculix/test/submodel.test.ts`: a bar under tension cut in the middle: submodel stress
  = global stress to 1e-6 (linear field interpolated exactly by C3D10).
- `apps/server/test/resolve-local.test.ts`: the three cases; fallback reasons.

## 11. Files touched and owned

`mesher-gmsh/python/submodel.py` and wrapper, `solver-calculix/src/submodel.ts`,
`apps/server/src/pipeline/singularity.ts` (the re-solve function only), `docs/RESULTS-METHOD.md`
(one section).

## 12. Dependencies and effort

After 30 (for measurement) and 00 (so submodel decks reuse kind parts). **L**.

## 13. Open questions

None.
