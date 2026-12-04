# Exemplar studies

Studies of reference projects, each with concrete recommendations mapped onto Loadpath's code.
Patterns only from GPL projects; no code copied.

- [prepomax-ux.md](prepomax-ux.md): PrePoMax (GPL-3.0), the closest open-source
  SolidWorks-Simulation-style front end on CalculiX. Model tree, selection, loads, mesh, results,
  errors, mouse and keyboard, and its new MCP agent interface, as prioritised UX changes.
- [vtk-js-viewport.md](vtk-js-viewport.md): Kitware vtk-js and ParaView Glance (BSD-3). GPU
  picking, lookup tables and banding, scalar bars, large result fields and deformation animation,
  mapped onto the R3F viewport for the 200k-element target.
- [desktop-ui-exemplars.md](desktop-ui-exemplars.md): opencode desktop (MIT), Monocode (MIT) and the
  Diffusion Studio editor (MPL-2.0, patterns only). Window chrome and traffic lights, depth without
  borders, alpha-ink tokens, status in the icon slot, scrubbable inspector fields, long-run
  progress, mapped to window.ts, styles.css and the shell, tree, inspector and activity components.
- [logo-research.md](logo-research.md): marks from looogos.com and cosmos.so that suit a precise
  engineering tool, why each works or fails at 16px, and the rules taken into the Loadpath mark.
- [freecad-bundle.md](freecad-bundle.md): FreeCAD-Bundle (LGPL-2.1, steps only), the conda-forge
  to DMG/AppImage/7z pipeline that ships CalculiX and Gmsh. Locking the env, closure-based
  trimming, rpath fixes, Python without launchers, signing and notarisation, mapped to
  `packaging/` and the electron-builder config, with the measured bundle sizes.
- [agent-tool-design.md](agent-tool-design.md): Anthropic, OpenAI, Google and MCP-spec guidance
  on tool and MCP design as 20 rules, with an audit of the 17 MCP tools and the CLI against them,
  what was changed, before/after token and eval measurements, and proposed server changes.
- [solidcraft.md](solidcraft.md): SolidCraft (Rust CAD with MCP): agent safety, licence infrastructure, verification, the live link.
- [solid-glass.md](solid-glass.md): Solid Glass (shadcn design system for AI apps): showing agent and background work.
- [pascal.md](pascal.md): Pascal Editor, second pass: unsaved changes and autosave, camera follow, see-through highlights, doctor, section view, test harness.
- [ansys-mechanical.md](ansys-mechanical.md): Ansys Mechanical (public info only): trust, error estimate, automation, textbook benchmark candidates.
- [free-fea-tools.md](free-fea-tools.md): Range FEA (GPL, ideas only) and Z88Aurora (freeware): onboarding, presets, trust.
