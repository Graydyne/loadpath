# Decisions for the spec sets

The open questions from `assemblies/`, `study-types/` and `loads-elements-results/`, answered so
the implementation lanes can start. Where a spec disagrees with this file, this file wins; the lane
that touches the spec updates it in the same commit. The founder can overturn any line; the ones
marked **founder** are still open.

## Shared

- One preparatory refactor lands every folder's kinds, codes, units and check ids together
  (`loads-elements-results/00` merged with `assemblies/00` and `study-types/00`), before any
  feature lane starts.
- Bodies, idealisation and thermal items ship in one study file version, v4, with migration from
  v3.
- NAFEMS cases are not committed or published until their licence is confirmed. Verification uses
  textbook closed-form cases, cited. Book section numbers marked "to be checked" are confirmed
  against the book before the benchmark lands, or the citation names only the book.
- MCP descriptions stay inside the existing budget: trim, never raise.

## Assemblies

- Touching bodies stay bonded by default, shown as proposals with a reason that a person or agent
  can change. Nothing is silently fused: overlaps that are not a recognised fit are refused with a
  plain fix.
- The proposal reach `max(0.05 mm, 0.002 × assembly diagonal)` is a fixed rule, not a setting.
- Rigid connector ends are accepted, with a note that they stiffen the faces they hold.
- Mortar contact is adopted only if its spike passes.
- Confirmed contact defaults to frictionless, said in the verdict; friction is one field.
- Modal, buckling and thermal solve contact as bonded, with a note.
- Bolt preload takes a force, a percentage of proof load (default 75%) or a tightening torque
  converted with a stated nut factor of 0.2. Metric sizes only in this wave.
- Pins are rigid in this wave.
- Copies of one part share one material row ("Bracket ×2"), which can be split.

## Study types

- Transient thermal and fatigue are their own study types.
- Room-temperature material properties, with a note, for the first thermal release.
- A custom S-N curve must name its source (a citation, or "own test data").
- Frequency: default excitation margin √2, stated. The first-mode convergence re-solve is on by
  default; a person can turn it off, and the verdict then says the mesh was not checked.
- Buckling: the knockdown is on by default, and the target is judged on the lower of buckling and
  yield.
- Textbook emissivity values are acceptable with their source. Fans and liquid cooling come later.
- The film-coefficient sensitivity re-solve always runs. Temperature limits default from the
  material when it has one.
- The stress-free temperature defaults to 20 °C.
- Prescribed temperature fields, worst-moment thermal stress from a transient run, and time-varying
  thermal loads come later.
- Fatigue ships before load cases (constant amplitude only), refuses welds, and defaults to 90%
  survival through the reliability factor, stated.
- A static study does not report frequency or buckling alongside its own result; that is a
  frequency study under load.

## Loads, elements, results, speed

- Remote loads stay deformable by default. A shell edge meeting a solid defaults to welded.
- Symmetry is suggested, not applied: the person or agent chooses to solve half.
- Not in this round: compression-only pads, parts that are part sheet and part solid, a flexible
  remote support, angular acceleration, load combinations.
- Beam sections are parametric plus cited tube sizes; no copied standard tables. Plastic materials
  wait until their sources are chosen.
- Solver: installers ship the PaStiX build of CalculiX (founder decision, 2026-12-07, accepting
  the open question of whether CalculiX is GPL-2.0-only; the email to its author still goes out).
  Every installer carries the complete corresponding source and build scripts, and SPOOLES stays
  one line away (`PASTIX_LICENCE` in `packaging/src/solvers.ts`) if the answer requires it.
  Threads and the iterative route (spec 32) still apply.
- The 60 s budget is measured on Apple silicon; an 8-core, 16 GB laptop's numbers are reported, not
  gated.
- Windows x64 and Linux x64 builds are approved (2026-12-10, PRD A10): offline installers built
  from the Apple-silicon Mac in an x86-64 Linux container, unsigned for now; what each build has
  been tested on is in `packaging/PLATFORMS.md`. The Intel Mac minimum is Electron 45's minimum
  macOS.
- Windows installers are signed with Microsoft Artifact Signing once Graydyne LLC passes its
  identity check; until then they are unsigned and SmartScreen warns. Windows and Linux builds do
  not update themselves yet.
