# 30 · 200k elements in 60 s: the budget, the measurement and the gate

Refines PARITY W1-speed (PRD: "a 200k-element static study answers in under a minute on a
recent laptop"). Effort **M**. Lane: speed (first in the lane; 31 and 32 are measured by it).

## 1. Goal and user story

- **Dev** runs a 200k-element study of the L-bracket on an Apple-silicon laptop and has the
  trusted verdict in under 60 s, with the live progress bar never stalled for more than 5 s.
- **An agent** calling `study_run` on the same model gets its reply in under 60 s and the
  `timings` block says where the time went.
- **The team** cannot merge a change that makes this slower by more than 10 % without seeing it.

## 2. Legacy vs Loadpath route

Legacy: the user picks the solver (direct or iterative), the number of cores and memory limits
in a settings dialog, and learns about convergence after the fact by re-running with a finer
mesh.

Loadpath: no solver settings exist (`chooseSolver` already picks by size and memory); the
convergence check that legacy users do by hand is built in, which is why it is the largest cost
today. The modern route is to keep the check and make it cheap (31), and to make the one-time
stages use the machine (32), with a measured budget per stage so every change is held to it.

## 3. Contracts

`contracts/src/results.ts` `StageTimings` (exists) gains `resolve: { kind: "local" | "global",
meshMs, solveMs, regions }` so the reply says which re-solve ran. No command changes. MCP: none.

## 4. Study file changes

None.

## 5. Mesher, 6. Solver deck

No change here: this spec sets the budget and the gate; 31 and 32 change the stages.

### The measurement today

`benchmarks/runs/timings.json` (2026-12-07, darwin-arm64, 18 cores, 24 GB, PaStiX build,
`examples/l-bracket.step` at 0.75 mm):

| Stage      | Time        | Note                                                     |
| ---------- | ----------- | -------------------------------------------------------- |
| import     | 0.1 s       |                                                          |
| mesh       | 11.6 s      | 198,397 C3D10, 304,538 nodes; single-threaded on purpose |
| deck write | 0.2 s       |                                                          |
| ccx        | 29.1 s      | PaStiX                                                   |
| read       | 1.1 s       |                                                          |
| re-solve   | 84.3 s      | global: remesh 289,693 elements 26.5 s + solve 57.8 s    |
| summary    | 5.8 s       |                                                          |
| **total**  | **132.3 s** |                                                          |

The run was taken with a load average of 7 to 13 and 8.5 GB swapped (`load` in the file), so
every number is pessimistic; the solve at 451k nodes swapping is the clearest victim.

### The budget (60 s total, 200k elements, M-class laptop, quiet machine)

| Stage      | Budget | How                                                                                              |
| ---------- | ------ | ------------------------------------------------------------------------------------------------ |
| mesh       | 9 s    | 32: 2D stage threaded; 3D stays single-threaded for determinism                                  |
| deck write | 0.3 s  |                                                                                                  |
| ccx        | 25 s   | 32: thread counts tuned by measurement; PaStiX where licensed                                    |
| read       | 1 s    |                                                                                                  |
| re-solve   | 15 s   | 31: local submodels around hot spots instead of a global re-solve                                |
| summary    | 3 s    | profile and fix (5.8 s today is unexplained; likely stress recovery and extremes over all nodes) |
| margin     | 6.7 s  |                                                                                                  |

The SPOOLES build (installers today, 32) has its own budget line: ccx ≤ 45 s, total ≤ 90 s,
until a faster solver ships there.

## 7. Results, verdict and trust impact

None from the gate. The verdict must not change: the gate also compares the verdict, the peak
trusted stress (±1 %) and the equilibrium residual of each timed run against the last accepted
run, so a speed change that weakens the answer fails.

## 8. UI

None new. The progress bar's stage labels gain "Checking the peak (local)".

## 9. Verification: the timing benchmark

`benchmarks/src/timings-run.ts` (exists, `TIMING_SIZES` 1.25 / 0.75 / 0.55 mm on the
L-bracket) becomes `bun run bench:timings`:

- Refuses to start when the 1-minute load average exceeds 2 or the machine is swapping (more
  than 10 MB swapped out in a 10 s look: on macOS allocated swap stays "in use" long after the
  pressure has gone, so its size says nothing), and says so (a noisy number is worse than none).
  `--force` records it with a `noisy: true` flag; the gate refuses to judge a noisy record.
- Three runs at 0.75 mm; the median is recorded per stage.
- Writes `benchmarks/runs/timings.json` with machine, build, solver and git hash.
- **Gate**: `bun run bench:timings --gate` fails when the median total exceeds the budget, or
  any stage exceeds its budget line by 20 %, or the total grew by more than 10 % against
  `benchmarks/timings-accepted.json` (committed: `benchmarks/runs/` is not), or the verdict,
  the trusted peak (±1 %) or the equilibrium residual (more than 2× the accepted one, floor
  0.01 %) changed. `--accept` makes a passing record the accepted one. Run on demand before a release and on any PR in the
  speed lane (no CI: the founder runs it, or an agent does on a quiet machine).
- Second part: a ribbed housing of about 200k elements from `fixtures/steps/` (made for the
  suite), so the budget is not tuned to one geometry.

## 10. Tests

- `benchmarks/test/timings-gate.test.ts`: the gate logic on recorded JSON (pass, stage over,
  total regression, noisy refusal).
- The summary profile: a unit test pins `summary.ts`'s work to O(n) passes (counts passes over
  the node array with an instrumented array in test).

## 11. Files touched and owned

`benchmarks/src/timings-run.ts`, `benchmarks/src/timings-gate.ts`,
`benchmarks/timings-accepted.json`, `StageTimings` in `contracts/src/results.ts` (one
field), `apps/server/src/pipeline/summary.ts` (profiling fixes only).

## 12. Dependencies and effort

None (does not need 00). **M**.

## 13. Open questions

1. Reference machine for the budget: the founder's M-series laptop (18 cores, 24 GB) is fast;
   the PRD says "a recent laptop". Hold the gate on an 8-core, 16 GB machine as well (slower by
   about 2×), or state the budget for the reference machine only?
