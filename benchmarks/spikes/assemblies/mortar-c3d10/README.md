# mortar-c3d10

Spec 05 adopts mortar contact (`TYPE=MORTAR`) only if 2.24 accepts C3D10 on both sides and it
does at least as well as face-to-face penalty.

**Deck.** The s2s-c3d10 press with `TYPE=MORTAR`.

**Result: accepted, not adopted.** ccx 2.24 runs mortar on C3D10 on both sides and carries the
load (reaction 1000 N exactly), so the question as asked passes. It does worse than face-to-face
penalty on every count the spec relies on (both builds):

| Check                                        | Mortar                                                                  | Face-to-face (s2s-c3d10) |
| -------------------------------------------- | ----------------------------------------------------------------------- | ------------------------ |
| contact pressure, MPa (10 expected)          | 7.81 to 10.11 at interior nodes, mean 9.54                              | 10.0 at every point      |
| edge slave nodes with no pressure            | 8                                                                       | –                        |
| sideways reaction of a frictionless press, N | 0.62                                                                    | 0                        |
| increments, iterations                       | 8, 69                                                                   | 6, 12                    |
| runtime                                      | 2.6 to 3.4 s                                                            | 0.5 s                    |
| `*CONTACT PRINT` CF per pair                 | refused: "can only be requested for contact of type SURFACE TO SURFACE" | yes                      |
| `*CONTACT PRINT` CSTR in the .dat            | nothing printed                                                         | yes                      |

Without CF, spec 05's per-pair forces and its force-balance trust check would have no source.
Mortar stays out; face-to-face penalty is the one formulation.
