# spring-plain-nodes

Spec 07 joins two rigid spiders with SPRING2 elements between their plain reference nodes
(translations) and their plain rotation nodes (whose translations are the rotations), with
`*SPRING, ORIENTATION=`, in a linear `*STATIC`.

**Deck.** A steel block (48 elements) held only by springs: a rigid spider (`*EQUATION`
u_i − u_R − θ × r = 0) over its x = 0 face, reference node R and rotation node Θ; SPRING2 from R to
a fixed ground node and from Θ to a fixed ground rotation node, all on axes rotated 45° about z
(local 1 along (1, 1, 0)/√2). Axial 1000 N/mm, shear 200 N/mm; torsion 2e6, bending 1e6 N·mm/rad.
100 N along x through R and a 1000 N·mm couple about x.

**Expected.** u_x = F/2 (1/ka + 1/ks) = 0.3 mm, u_y = F/2 (1/ka − 1/ks) = −0.2 mm;
θ_x = T/2 (1/kt + 1/kb) = 7.5e-4 rad, θ_y = T/2 (1/kt − 1/kb) = −2.5e-4 rad.

**Result: pass, exact** (both builds, under 0.1 s): 0.3, −0.2 mm, 7.5e-4, −2.5e-4 rad; ground
reactions −100 N and −1000 N·mm. The orientation is honoured, rotations ride on plain-node
translations, and nothing nonlinear is needed.
