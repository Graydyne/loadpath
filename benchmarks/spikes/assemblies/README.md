# CalculiX assembly spikes

The nine deck spikes of [spec 00](../../../docs/specs/assemblies/00-foundation.md) (section 6):
small CalculiX 2.24 decks that settle what the assembly specs could not settle from the manual.
Each folder holds the decks, `expected.json` (every expected number, its tolerance and its
source), `result.json` (the last recorded run, both builds) and a README.

```sh
bun run --cwd benchmarks spikes:assemblies            # both ccx builds, prints every check
bun run --cwd benchmarks spikes:assemblies --spike s2s-c3d10 --build pastix
bun run --cwd benchmarks spikes:assemblies --record   # rewrite each result.json
bun run --cwd benchmarks spikes:assemblies:decks      # regenerate the decks (make_decks.py)
```

The run exits 1 when a spike's verdict differs from the one recorded in its `expected.json`;
`benchmarks/test/spikes-assemblies.test.ts` checks the same with the PaStiX build in `bun run
test`. Builds: the PaStiX ccx the product uses (`.tools/ccx-pastix`) and the conda-forge SPOOLES
ccx (`.tools/env`); both are 2.24 and gave the same verdicts and numbers.

Each check has a role. **question** checks answer the spec's question as the spec asked it;
**stand-in** checks test what replaces it when it fails; **finding** checks record something the
spike showed that a spec must know, and are not part of a verdict.

| Spike                                                      | Spec | Question                                    | Stand-in                                   |
| ---------------------------------------------------------- | ---- | ------------------------------------------- | ------------------------------------------ |
| [tie-c3d10-gap](tie-c3d10-gap/README.md)                   | 03   | pass                                        | –                                          |
| [s2s-c3d10](s2s-c3d10/README.md)                           | 05   | pass                                        | –                                          |
| [mortar-c3d10](mortar-c3d10/README.md)                     | 05   | pass (accepted), not adopted                | –                                          |
| [contact-determinism](contact-determinism/README.md)       | 05   | pass for converging runs only               | pass (`*CONTROLS` alea = 0)                |
| [hard-is-linear](hard-is-linear/README.md)                 | 05   | pass                                        | –                                          |
| [clearance-negative](clearance-negative/README.md)         | 06   | **fail** on curved faces                    | pass (interference written into the nodes) |
| [spring-plain-nodes](spring-plain-nodes/README.md)         | 07   | pass                                        | –                                          |
| [beam-rotation-equation](beam-rotation-equation/README.md) | 08   | **fail** (B31 CIRC refused; rotations lost) | pass (B32 CIRC with a knot)                |
| [pretension-beam](pretension-beam/README.md)               | 09   | **fail** (shear lost, joint 20% soft)       | pass (knots at the cut plus cut equations) |

Every body is a structured block of C3D10 tetrahedra written by `make_decks.py` (no Gmsh), 48 to
648 elements. Units mm, N, MPa.

[press-point-contact](press-point-contact/README.md) (spec 09, PRD §13 gap 6) is a later spike on
Gmsh meshes and the product's own deck, run by hand rather than by `spikes:assemblies`: the Hertz
sphere never closed because its contact pair held the symmetry faces, not the curved face.
