# beam-rotation-equation

Spec 08 models a bolt's shank as a B31 beam (`SECTION=CIRC`) whose end nodes' dofs 4 to 6 are
tied by `*EQUATION` to a spider's rotation node, so bending and torsion reach the solid.

**Decks.** A shank 100 mm long, d = 8 mm, fixed at its base; a steel block on its tip joined by a
spider whose R and Θ are tied to the beam's end (dofs 1 to 3 to R, dofs 4 to 6 to Θ). On the block,
10 N sideways 5 mm above the tip and a 1000 N·mm torque. `beam_b31_circ` is spec 08's shank;
`beam_b31_pipe` tries a round B31 as a solid pipe; `beam_b32_circ` uses B32; `beam_b32_circ_knot`
adds a 1 mm free stub of half the diameter at the tip.

**Expected** (Euler–Bernoulli): tip displacement F L³/3EI + F e L²/2EI = 0.08487 mm, tip rotation
F L²/2EI + F e L/EI = 1.3026e-3 rad, twist T L / GJ = 3.0789e-3 rad.

**Result: fail as specced; the stand-in passes** (both builds, under 0.4 s).

| Deck            | Outcome                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------- |
| B31 CIRC        | refused: "linear beam element with circular cross section. Please use quadratic elements" |
| B31 PIPE        | refused: "PIPE can only be used for B32R elements"                                        |
| B32 CIRC        | runs with no error or warning, but the rotations are lost: tip 0.94 mm, twist 3.5e10 rad  |
| B32 CIRC + knot | tip 0.08429 mm (−0.67%), rotation 1.2950e-3 (−0.59%), twist 3.1478e-3 rad (+2.2%)         |

Why: ccx honours `*EQUATION` terms on a beam node's dofs 4 to 6 only when the node is a "knot"
(gen3dmpc.f, `rig(node) /= 0`); otherwise they land on an expanded node's translations and the
rotation silently goes. A knot forms only where a node is expanded more than once (gen3dnor.f:
different thickness, section, normal or element type); in a static step a rotational `*BOUNDARY`
or moment makes a mean-rotation MPC instead, not a knot. The stub (B32, half the diameter, free
far end, no load) forces the knot.

Two more things spec 08 must know: the CIRC data line is the two axis lengths, the diameter
twice ("8., 8."), not the radius; and B31 expands to C3D8I, B32 to C3D20R (manual). Torsion of
the expanded CIRC section is 2.2% soft.
