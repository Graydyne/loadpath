# tie-c3d10-gap

Spec 03 (bonded ties) writes `*TIE, POSITION TOLERANCE=gap + 0.25 h, ADJUST=NO` across real gaps
and reads the nodes ccx could not tie.

**Decks.** Two steel bars, 10 × 10 mm, 20 mm long each, end to end with a 0.1 mm gap,
non-matching C3D10 meshes (96 and 270 elements); the finer bar is the slave. One end held, 10 MPa
pulling the other. `tie_gap` has `ADJUST=NO`, `tie_gap_adjust` leaves ccx's default, `tie_gap_miss`
makes the slave face 12 mm tall against a 10 mm master.

**Expected.** Free-end displacement σ(L_A + L_B)/E = 1.9048e-3 mm (the gap bridged rigidly);
reaction −1000 N; slave face still at x = 20.1 with `ADJUST=NO`; the seven slave nodes at y = 12
reported as not tied.

**Result: pass** (both builds, 0.2 s).

| Check                            | Expected    | Measured   |
| -------------------------------- | ----------- | ---------- |
| free-end displacement, mm        | 1.9048e-3   | 1.9072e-3  |
| reaction, N                      | −1000       | −1000      |
| slave face x, `ADJUST=NO`, mm    | 20.1        | 20.1       |
| slave face x, default adjust, mm | 20.0        | 20.0       |
| nodes reported not tied          | 7 at y = 12 | the same 7 |

**What spec 03 must change.**

- The file is `<job>_WarnNodeMissTiedContact.nam` (gentiedmpc.f), not
  `WarnNodeMissMasterIntersect.nam`.
- ccx writes it on every run, and it also lists slave nodes whose dof a support already holds
  ("DOF 2 of node 10001 is not active; no tied constraint is generated"): 13 nodes in the fully
  tied deck. Read the misses from the log's "no tied MPC generated for node N" warnings (or the
  file minus those nodes), or every support on a tied face reports a false miss.
- Default adjust moves slave nodes onto the master: with a real gap, `ADJUST=NO` is needed.
