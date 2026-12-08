# s2s-c3d10

Spec 05 (contact) uses face-to-face penalty contact (`TYPE=SURFACE TO SURFACE`) on C3D10 faces and
reads each pair's force from `*CONTACT PRINT, SLAVE=, MASTER=` with `CF`.

**Deck.** Two steel blocks 10 × 10 × 10 mm stacked, non-matching meshes (48 and 162 elements),
touching with no gap; 10 MPa on the top; symmetry planes on two sides, the base held. LINEAR
overclosure with K = 10 E / h = 6.3e5 N/mm³ (spec 05's rule), increments 0.1 / 0.25.

**Expected.** Normal force p A = 1000 N over 100 mm²; uniform 10 MPa; top displacement
p H / E + p / K = −9.6825e-4 mm.

**Result: pass** (both builds, 0.5 s; 6 increments, 12 iterations).

| Check                   | Expected   | Measured   |
| ----------------------- | ---------- | ---------- |
| CF normal force, N      | 1000       | 1000       |
| CF contact area, mm²    | 100        | 100.002    |
| mean CSTR pressure, MPa | 10         | 9.9998     |
| top displacement, mm    | −9.6825e-4 | −9.6825e-4 |

The CF block is titled "statistics for slave set C1S, master set C1M"; its last line is area,
normal force (negative is compression) and shear force.
