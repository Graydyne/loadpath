# Clean-room rules

Loadpath is built to feel familiar to people who use commercial FEA tools, SolidWorks Simulation in particular, while containing none of their proprietary material. Everything here was written independently, from public information.

## Allowed sources

- Published documentation, textbooks, papers and standards, such as NAFEMS benchmarks, Roark, Peterson, and the code_aster V-manuals.
- General FEA and CAD conventions shared across the industry: the names of supports and loads, a study tree with a properties panel, and the layout of colour plots and legends.
- Watching a tool's behaviour from the outside, as a user does.
- Open-source projects under their licences. Permissive code (MIT, Apache-2.0) may be reused with attribution in `ATTRIBUTION.md`. Copyleft projects (GPL and LGPL, such as FreeCAD, PrePoMax and CalculiX's own sources) are read for ideas only; no code from them is copied. CalculiX and Gmsh run as separate, unmodified programs, apart from the documented PaStiX patch, under their own licences.

## Forbidden

- Any vendor code, icons, images, help text, tutorial content, sample models or report templates.
- Reading or writing vendor-native file formats such as `.sldprt`, `.sldasm` or `.cwr`. Geometry comes in as STEP.
- Running commercial tools to generate reference data, test answers or screenshots for the repo. Benchmark answers come from published sources, cited.
- Screenshots of other products in the repo. Design-research images stay outside it.
- Vendor trademarks in product text that users, agents or reports see, or in code identifiers. Examples: SOLIDWORKS, PropertyManager, FeatureManager, SimulationXpress. A plain reference to a competitor in docs, such as "familiar to SolidWorks users", is fine.

## Deliberate exception

Plot and result names follow the conventions SolidWorks users already know, such as `Stress1 (-vonMises-)`, `URES` and `N/mm^2 (MPa)`. These are short functional labels, not copyrightable expression, and we kept them on purpose for familiarity (decision of 2026-12-03). They live in one table, `packages/viewport/src/fields.ts`.

## Enforcement

`test/clean-room.test.ts` fails if a listed trademark appears in user-facing strings, CLI or MCP text, report output, or identifiers under `apps/` and `packages/`.
