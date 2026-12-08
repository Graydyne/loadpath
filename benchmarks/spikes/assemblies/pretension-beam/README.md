# pretension-beam

Spec 09 preloads a bolt with `*PRE-TENSION SECTION, ELEMENT=` on a short beam between two real
shank halves: `*CLOAD` on the pretension node in step 1, `*BOUNDARY, FIXED` in step 2.

**Decks.** The shank is B32 CIRC (B31 CIRC is refused, see beam-rotation-equation), the
pretension element a 0.1 mm B31 (deleted by ccx, any section).

- Joint: the bolt, d = 8, anchored at z = 0, clamps a 20 × 20 × 20 mm block (E = 70 GPa, ν = 0)
  through a spider on its top face. Step 1: 10 kN preload. Step 2: the cut fixed, 5 kN pulling the
  joint apart. `pretension_joint_noknots` is the spec's deck; `pretension_joint` adds knot stubs
  at both cut nodes and the head.
- Shear: the beam-rotation-equation set-up with the shank cut at mid-length. Step 1 locks the
  cut, step 2 fixes it and loads the block sideways and in torsion. `pretension_shear` is the
  spec's deck, `pretension_shear_knots` adds knots at the cut, `pretension_shear_knots_eq` also
  writes Loadpath's own equations across the cut (dofs 1, 2, 4, 5, 6 of one cut node equal to the
  other's).

**Expected.** Step 1 joint compression = 10,000 N. Step 2, joint diagram: bolt F0 + Φ P, joint
F0 − (1 − Φ) P, Φ = kb / (kb + kj) = 0.2748 with kb = E A / 19.9 mm and kj = E A / H: bolt
11,374 N, joint 6,374 N. Shear: as beam-rotation-equation (0.08487 mm, 1.3026e-3, 3.0789e-3 rad).

**Result: fail as specced; the stand-in passes** (both builds, 0.8 to 1.8 s).

| Check                              | Expected  | Spec's deck       | Knots  | Knots + cut equations |
| ---------------------------------- | --------- | ----------------- | ------ | --------------------- |
| step 1 joint compression, N        | 10,000    | 10,000            | 10,000 | –                     |
| step 2 bolt force, N               | 11,374    | 11,020 (Φ = 0.20) | 11,369 | –                     |
| step 2 joint compression, N        | 6,374     | 6,020             | 6,369  | –                     |
| side load through the cut: tip, mm | 0.08487   | −7.3e9 (no error) | −4.1e9 | 0.08331 (−1.8%)       |
| tip rotation, rad                  | 1.3026e-3 | –                 | –      | 1.2776e-3 (−1.9%)     |
| twist, rad                         | 3.0789e-3 | –                 | –      | 3.1446e-3 (+2.1%)     |

- The preload itself works: `*CLOAD` on the pretension node and `*BOUNDARY, FIXED` behave as
  the manual says.
- The pretension MPC joins the cut axially only: shear and bending do not cross it, and ccx
  reports no error, just displacements of 1e9 mm. Loadpath must write the cross-cut equations
  itself, and they need knots at both cut nodes, or the rotation terms are lost (see
  beam-rotation-equation).
- Without knots, the pretension force and the bolt's end forces act on one expanded node each:
  a local 3D load in the stubby shank (L/d = 2.5) that leaves the bolt's stiffness 32% low. A lone
  B32 bar pulled at a non-knot node stretches 27% too far with two elements and 79% with eight;
  with a knot, 0.8%.
