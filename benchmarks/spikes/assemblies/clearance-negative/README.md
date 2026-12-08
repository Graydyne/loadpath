# clearance-negative

Spec 06 (shrink fit) sets the interference with `*CLEARANCE, VALUE=-δ` on a coaxial face-to-face
pair whose faces coincide, so a coarse mesh on a curved face does not change it.

**Decks.** A quarter of a hollow steel shaft (a = 5, b = 10 mm) in a steel hub (b = 10,
c = 20 mm), 2 mm thick, plane stress, symmetry planes; δ = 0.02 mm radial.

- `fit`, `fit_fine`: faces coincide at r = b, `*CLEARANCE VALUE=-0.02`; 6 and 8 elements per
  quarter (216 elements), then 18 and 24 (648).
- `fit_shifted`, `fit_shifted_fine`: the same meshes with the interference written into the
  shaft's face nodes (outer element layer stretched by δ, mid-side nodes by δ/2), no
  `*CLEARANCE`.
- `flat_clearance`: the s2s press with `*CLEARANCE VALUE=-0.01` and both outer faces held.

**Expected.** Lamé, plane stress, one material: p = E δ / (b [(c²+b²)/(c²−b²) + (b²+a²)/(b²−a²)])
= 126.0 MPa; hub bore displacement u = b p / E [(c²+b²)/(c²−b²) + ν] = 0.01180 mm; contact area
(π/2) b t = 31.42 mm². Flat: δ / (H/E + 1/K) = 103.28 MPa.

**Result: fail for `*CLEARANCE` on a curved face; the stand-in passes** (both builds, 8 to 9 s).

| Check                                       | Expected | Measured                   |
| ------------------------------------------- | -------- | -------------------------- |
| `*CLEARANCE`, coarse: bore displacement, mm | 0.01180  | 0.00987 (−16%)             |
| `*CLEARANCE`, fine: bore displacement, mm   | 0.01180  | 0.01141 (−3.3%)            |
| `*CLEARANCE`, fine: mean pressure, MPa      | 126      | 333, from 1.8 to 782       |
| `*CLEARANCE`, fine: contact area, mm²       | 31.42    | 11.37                      |
| nodes shifted, coarse: bore displacement    | 0.01180  | 0.01170 (−0.85%)           |
| nodes shifted, fine: bore displacement      | 0.01180  | 0.01178 (−0.17%)           |
| nodes shifted, fine: mean pressure, MPa     | 126      | 125.7, from 122.4 to 131.5 |
| nodes shifted, fine: contact area, mm²      | 31.42    | 31.45                      |
| flat `*CLEARANCE`: pressure, MPa            | 103.28   | 103.26, uniform            |

Why: ccx applies `*CLEARANCE` by moving each slave node along the normal of the flat master
triangle it projects onto, by (clearance − distance to that triangle) (adjustcontactnodes.f).
On a curved bore the triangles are chords, so the shift varies with the facets; on flat faces it
is exact. Spec 06's stand-in: Loadpath writes the interference into the slave face's node
coordinates (from the B-rep radii, exact), leaves `*CLEARANCE` out, and keeps it for flat fits
only if a flat fit is ever needed.
