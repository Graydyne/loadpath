# contact-determinism

Spec 05 promises the same setup gives the same number. After a divergence, face-to-face contact
removes contact elements "in an aleatoric way" (manual 6.10.2).

**Decks.** `press` (the s2s-c3d10 deck), `press_friction` (μ = 0.2, one full increment) and
`press_friction_alea0` (the same with `*CONTROLS, PARAMETERS=CONTACT` and alea = 0), each run
twice with one thread; `press` also with four threads.

**Result: pass for runs that converge; the random path is real.** Both builds, 1.9 to 2.2 s.

| Check                                       | Expected | Measured |
| ------------------------------------------- | -------- | -------- |
| `press` twice, .frd identical               | yes      | yes      |
| `press_friction` twice, identical           | yes      | yes      |
| alea = 0 accepted ("alea = 0.0" in the log) | yes      | yes      |
| alea = 0 twice, identical                   | yes      | yes      |
| 1 thread against 4 threads, identical       | wanted   | **no**   |
| a run reached the random-removal branch     | no       | no       |

- The .frd carries the date and time (`1UDATE`, `1UTIME`), so "byte-identical" means identical
  without those two lines.
- No deck here diverged, so none reached the random removal (gencontelem_f2f.f line 611,
  `call random_number(harvest)`, set only after a divergence with a stable contact count). That
  branch is not reproducible: ccx never calls `random_seed`, and gfortran 7 and later seed
  `random_number` from the operating system when it is not called (checked: the same three-line
  program printed different numbers on two runs; the bundled ccx links the same libgfortran 5).
  So spec 05 sets `*CONTROLS, PARAMETERS=CONTACT` with alea = 0 always, not only after a failed
  check: the data line `, 0.` keeps the default delcon and turns removal off.
- Four threads change round-off digits (about 1e-11 on values near 1, both builds). "The same
  number" holds to round-off across machines with different core counts, not to the byte.
