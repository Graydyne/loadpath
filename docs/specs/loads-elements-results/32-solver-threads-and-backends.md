# 32 · Threads, solver back-ends and the PaStiX licence

Refines PARITY W1-speed (solver side). Effort **M** for the measured tuning and the iterative
route; each licence route in §6.3 is its own decision and its own effort. Lane: speed (parallel
with 31 after 30).

## 1. Goal and user story

- **Dev on Windows** (SPOOLES build) gets the same 200k-element study in under 90 s, not 140 s+.
- **Dev on a Mac** gets ccx's share of the 60 s budget (25 s) without any setting.
- **The founder** gets a clear choice on how a fast direct solver can ship in installers, with the
  licence facts and costs.

## 2. Legacy vs Loadpath route

Legacy: a solver menu (direct sparse, iterative PCG, "automatic"), a core-count field, an
out-of-core switch, and a memory limit; users learn which to pick by folklore.

Loadpath keeps "no setting": `chooseSolver(nodeCount, available, memory)` picks per build and
per size, and this spec changes its table **only from measurements** recorded by 30's gate.

## 3. Contracts

`LinearSolver` (`solver-calculix/src/types.ts`) gains `"iterative-cholesky"` (ccx `SOLVER=
ITERATIVE CHOLESKY`, present in every ccx 2.24 build, manual `*STATIC`). No user-facing
contract; `timings.solver` already reports it.

## 4. Study file changes

None.

## 5. Mesher

- Profile `mesh_step.py` at 200k: time split between 1D/2D (surface) and 3D (volume), and
  optimisation passes.
- If the 2D share is > 2 s, set `Mesh.MaxNumThreads2D` to the pool's share (Gmsh option, Context7
  /sasobadovinac/gmsh) while keeping `Mesh.MaxNumThreads3D = 1` and the Delaunay 3D algorithm.
  Determinism must hold: 2D meshing in parallel is per surface, and each surface's mesh does not
  depend on scheduling; the acceptance is 20 runs with byte-identical `.msh` hashes on two
  machines. HXT stays off (it leaves elements 10–15 % larger than the size field asks, found when
  the current options were chosen).

## 6. Solver

### 6.1 Threads, by measurement

ccx is run with `OMP_NUM_THREADS`, `CCX_NPROC_STIFFNESS`, `CCX_NPROC_EQUATION_SOLVER` and
`CCX_NPROC_RESULTS` from the pool (`cores.ts`, 8 per solve by default). A sweep at 200k on the
reference machine for 4, 6, 8, 12 and 16 threads per stage, PaStiX and SPOOLES, picks the
default; performance cores only on Apple silicon (`sysctl hw.perflevel0.physicalcpu`), since
efficiency cores slow a synchronised factorisation. SPOOLES's multithreaded build was seen
running "Using up to 4 cpu(s) for spooles": the sweep checks whether that cap comes from our
environment or the build.

### 6.2 The iterative route for builds without PaStiX

SPOOLES took 140 s at 170k elements and 1,104 s at 475k (earlier runs). ccx's
`ITERATIVE CHOLESKY` (preconditioned conjugate gradients with an incomplete Cholesky
preconditioner) needs far less memory and is often faster on well-conditioned solid models of
quadratic tets, slower or failing on badly conditioned ones (thin shells, near-mechanisms, large
stiffness contrasts).

`chooseSolver` gains, for builds without PaStiX: iterative-cholesky above a node count set by
the sweep, when the model has only solid elements and no rigid or tie parts; SPOOLES otherwise.
If ccx reports non-convergence, the run retries with SPOOLES once (the attempt is in `timings`).
The equilibrium check already guards the answer.

### 6.2a Findings so far (2026-12-07, speed lane)

What CalculiX 2.24 itself does, read from its bundled source (`ccx_2.24/src`, the tarball
`scripts/build-ccx-pastix.sh` builds from):

- `*STATIC, SOLVER=` takes `SPOOLES`, `ITERATIVE SCALING`, `ITERATIVE CHOLESKY`, `SGI`, `TAUCS`,
  `PARDISO` and `PASTIX`; anything else is a warning and the default solver (`statics.f`, the
  `isolver` table).
- Threads: each parallel stage reads its own variable first, then `OMP_NUM_THREADS`, capped at
  `NUMBER_OF_CPUS` or the machine's processor count: `CCX_NPROC_STIFFNESS` (assembly,
  `mafillsmmain.c`), `CCX_NPROC_EQUATION_SOLVER` (SPOOLES, `spooles.c`, which prints "Using up to
  N cpu(s) for spooles"), `CCX_NPROC_RESULTS` (stress recovery, `opmain.c`). The 2.24 source has
  no cap of 4 on SPOOLES: the earlier "up to 4" came from the thread count we passed. PaStiX takes
  min(`MKL_NUM_THREADS` or `OMP_NUM_THREADS`, `CCX_NPROC_EQUATION_SOLVER`) (`pastix.c`).
- Both iterative solvers stop when the largest residual is below 0.005 times the mean nonzero
  load entry (`pcgsolver.c`, `c1=0.005`), with no setting, and run on one thread (`preiter.c`,
  `pcgsolver.c` have no threading).

Measured on the L-bracket at 0.75 mm (198,397 C3D10, 304,538 nodes; M5 Pro, 18 cores, 24 GB) on a
machine shared with other agents (1-minute load 16 to 50, swapping), so absolute times are
pessimistic:

| Solver (ccx alone, 8 threads) | Time  | Iterations | Reaction vs 2 kN applied   |
| ----------------------------- | ----- | ---------- | -------------------------- |
| PaStiX, inside the full study | 29 s  | –          | exact (6.6e-10 N off-axis) |
| ITERATIVE CHOLESKY            | 736 s | 1,214      | 1999.96 N, 0.26 N off-axis |

`ITERATIVE CHOLESKY` is single-threaded and about 25 times slower than PaStiX here, so §6.2's
route is not built: `LinearSolver` does not gain it, and `chooseSolver` is unchanged (PaStiX
while its memory estimate fits, then SPOOLES, then iterative scaling to avoid swapping). With
the installers now shipping PaStiX (DECISIONS), the route mattered only for Windows, which is on
hold. What was built instead: any linear solver that fails at run time (a crash, an error, no
convergence, unreadable results) is solved again once with SPOOLES, and the verdict says so in
plain words (`solveLinearStatic`, `test/runner-retry.test.ts`).

The thread sweep of §6.1 is still to be measured on a quiet machine (`bun run bench:timings`
refuses above a load of 2); until then the default stays 8 threads per solve. On the M5 Pro the
first core cluster (`hw.perflevel0`) is 6 "Super" cores and the second 12 "Performance" cores, not
efficiency cores, so "performance cores only" must be measured, not assumed.

### 6.3 Factorisation reuse across load cases

Honest limit: ccx 2.24 assembles and factorises in every `*STEP`; there is no keyword to reuse a
factor across steps. PaStiX in ccx reuses its ordering and symbolic analysis when the sparsity
pattern is unchanged (the "redo" flag in `pastix.c`), which saves the analysis, not the numeric
factorisation. Stand-in: several load cases go into **one deck** as several steps (no process
start, one mesh read), and the study-types spec's load-case work uses that; for linear statics
a person-facing "load combinations" feature can be built by superposing solved unit cases
in Loadpath, with no re-solve at all (open question 3).

### 6.4 Faster direct solvers in installers: the licence routes

Facts: CalculiX source headers say GPL "version 2" with no "or later" (`gen3delem.f` and every
file); PaStiX is LGPL-3.0. LGPL-3.0 code cannot be combined with GPL-2.0-only code in a
distributed binary, which is why `PASTIX_LICENCE` blocks it in `packaging/src/solvers.ts`.
Routes, for the founder (none is taken by this spec):

| Route                                                                                                                                       | Platforms          | Licence position                                                                                                                                                                   | Effort                                         | Cost                      |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------- |
| A. Ask the CalculiX author to license ccx "GPL-2.0-or-later" (or grant an exception for PaStiX)                                             | all                | Removes the conflict                                                                                                                                                               | S (a letter)                                   | none; outcome uncertain   |
| B. Apple Accelerate sparse solvers (Sparse Solvers in Accelerate: Cholesky and LDLᵀ, multithreaded) through a GPL ccx patch adding a solver | macOS              | GPL-2's system-library exception covers OS components; the patch is GPL and published with the source offer                                                                        | M–L (a ccx patch, maintained against releases) | none                      |
| C. Intel oneMKL PARDISO (ccx's `SOLVER=PARDISO` exists)                                                                                     | Windows, Intel Mac | oneMKL's Intel Simplified Software License is not GPL-compatible and is not a system library; shipping a combined binary is a licence risk even though other free front ends do it | S (a build)                                    | none in money; legal risk |
| D. Ship ccx without PaStiX; offer PaStiX as a separate, user-initiated download                                                             | all                | The person combines them; arguable, needs counsel                                                                                                                                  | M                                              | counsel's time            |
| E. Iterative route (6.2) and threads only                                                                                                   | all                | No issue                                                                                                                                                                           | M (this spec)                                  | none                      |

This spec builds E. B is the most promising fast route on macOS; A costs a letter and might
unblock everything.

## 7. Results, verdict and trust impact

None, by construction: 30's gate compares verdicts and peaks.

## 8. UI

None.

## 9. Verification

- Thread sweep table and the chosen defaults recorded in `benchmarks/REPORT.md` (timings section).
- Iterative route: every benchmark case solves with iterative-cholesky forced and matches its
  reference as tightly as with SPOOLES; the L-bracket 200k on the SPOOLES build ≤ 90 s total.
- Determinism: 20 identical mesh hashes with 2D threads on.

## 10. Tests

- `solver-calculix/test/choose-solver.test.ts`: the new table (sizes, element kinds, fallbacks).
- `solver-calculix/test/runner-retry.test.ts`: non-convergence retries with SPOOLES once.
- `mesher-gmsh/test/determinism.test.ts`: extended to threaded 2D.

## 11. Files touched and owned

`solver-calculix/src/solve.ts` (`chooseSolver`), `types.ts` (`LinearSolver`), `runner.ts`
(retry), `server/src/cores.ts` (performance-core count), `mesher-gmsh/python/mesh_step.py`
(thread options only), `benchmarks/REPORT.md` timings section.

## 12. Dependencies and effort

After 30. **M** (route E). Route B **M–L** if chosen.

## 13. Open questions

1. Licence route: write to the CalculiX author (A), build the Accelerate patch (B), accept the
   MKL risk on Windows (C), or stay with E for now?
2. Get a legal opinion on D (user-initiated PaStiX download) before considering it?
3. Load combinations by superposition of unit load cases (no re-solve): a feature to spec?
