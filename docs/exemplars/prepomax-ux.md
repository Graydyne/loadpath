# PrePoMax: UX lessons for Loadpath

Study of PrePoMax (GPL-3.0, C#/WinForms on ActiViz VTK, CalculiX solver), the closest open-source
SolidWorks-Simulation-style front end. Patterns only: no code was copied, and none may be (GPL).

- Source studied: shallow clone of `gitlab.com/MatejB/PrePoMax` at `72f916f` (2026-11-04). The
  README now says development has moved to `github.com/PrePoMax/PrePoMax` and the GitLab project is
  archived; re-check there before relying on anything below.
- Files read: `UserControls/ModelTree.cs` (+ Designer), `PrePoMax/Forms/*` (00_Advisor,
  00_Common/FrmSelectItemSet, 11_MeshSetup, 55_Load, 62_Query, 81_Animation, 82_ResultFieldOutput,
  61_Settings), `PrePoMax/Annotations/*`, `CaeGlobals/Selection/*`, `vtkControl/vtkControl.cs`,
  `vtkControl/vtkInteractorStyleControl.cs`, `vtkControl/vtkMax/Widget/*`, `AgentSkill/prepomax/SKILL.md`,
  `Python_API_Overview.md`. The repo has no UI screenshots (only splash images), so this is from source.

## What PrePoMax is, in one paragraph

Three trees in tabs (Geometry, FE Model, Results). Every item is edited in a PropertyGrid form
(category → name → value, with a description line at the bottom) that live-highlights its region
while open. Selection is a separate floating "Set Selection" dialog with modes (node, element, edge,
surface, part, edge angle, surface angle, geometry) and Shift-add / Ctrl-remove. Results are a
CalculiX field-output tree (DISP, STRESS → MISES, S11 …) with a scalar bar, a top-left status block
(step, increment, deformation scale) and min/max annotations. Errors arrive as modal message boxes
plus an output window. As of late 2026 it also serves its own MCP endpoint and ships an agent skill,
so "agent-drivable FEA front end" is no longer unique to Loadpath.

## Where Loadpath already matches or beats it (do not regress)

- Force on several faces is a total spread by area, and `LoadPM.tsx` says so ("Total force, spread
  over the faces"). PrePoMax's concentrated load `F1/F2/F3` is **per node** (`ViewCLoad.cs`
  descriptions), a classic trap; its "Surface traction" is the total. Keep Loadpath's wording.
- Pre-solve problems are inline (`RunControl.tsx` problem list with a Fix button per problem;
  `SetupGuide.tsx` "N steps left"). PrePoMax uses modal `MessageBoxes.ShowError/ShowWarning` and an
  output log. Never copy that.
- Deformation is a vertex-shader uniform (`part-material.ts` `uDeform`), so animation is free.
  PrePoMax precomputes frames (`FrmAnimation`: frame count, "use graphics card RAM").
- Lost / re-matched targets after a geometry change already warn in the tree (`study-view.ts`
  `targetWarning`) and checks skip lost targets (`packages/study/src/checks.ts`).
- Singular regions are hatched and left off the legend range (`plot.ts`, `Legend.tsx`). PrePoMax
  has no equivalent; its closest is a user "Limit" field output (`ViewResultFieldOutputLimit.cs`).

## Recommendations, in priority order

Each keeps DESIGN.md's density rules: nothing new is permanently visible; everything is a menu,
popover, hover or keyboard path on something that already exists.

### 1. Make probes live: bind them to the mesh, not to a frozen number (correctness)

- **PrePoMax:** a probe is a `NodeAnnotation` holding a node id. On every redraw
  `GetAnnotationData` re-reads the current field's value at that node and places the label at the
  node's **deformed** position (with the arrow to the scaled node). Switch from MISES to DISP and
  every probe updates.
- **SolidWorks users expect:** probe results follow the active plot; probes sit on the deformed
  shape; the Probe Result list updates when the plot changes.
- **Loadpath today:** `PartMesh.tsx` `onClick` computes `value` once and stores `{at, value, unit}`
  in `ui-store.ts` `Probe`. `Viewport.tsx` renders `probes` for whatever `field` is active, so after
  switching from von Mises to Displacement the label still shows the old MPa value, now captioned
  as part of the displacement plot. `Probes.tsx` places labels at the undeformed `at`, so with
  Deformed on they float off the surface. The raycast runs on undeformed CPU positions while the
  shader draws the deformed shape, so clicking the deformed part picks the wrong spot.
- **Change:** store a probe as `{ triangle, bary }` (or skin vertex ids + weights), never a value.
  Derive the value from the active `PlotField.valueAt` and the position from
  `position + displacement * deform` on every render. Clear or re-evaluate probes when results
  change (`results.skin.positions` key). Pick on the deformed shape (see
  `vtk-js-viewport.md` §1, GPU picking renders through the same vertex shader). Add a regression
  test at the `plotField`/probe boundary: probe, switch plot, assert the label's value is the new
  field's. This is principle 1 ("never silently wrong"), so it outranks every polish item.

### 2. A right-click context menu on faces in the viewport

- **PrePoMax:** right button in the viewport is reserved for menus (`vtkInteractorStyleControl`
  right-press raises `RightButtonPressEvent`); rotate is middle-drag, select is left.
- **SolidWorks users expect:** right-click a face → Fixtures / External Loads / Mesh Control / Probe
  on that face, preselected. This is the single fastest way to set up a study and a large part of
  hitting O2 (STEP to result in under 10 minutes).
- **Loadpath today:** `Viewport.tsx` maps `RIGHT: MOUSE.PAN`; there is no viewport context menu
  (`grep onContextMenu` finds none). Face-scoped actions are reachable only via the tree folder menus
  or the command bar, then picking.
- **Change:** right-click **without drag** (reuse `CLICK_SLOP_PX`) on a face opens the existing
  `ActionMenu`/`context-menu.tsx` with "Fixed Geometry…", "Force…", "Pressure…", "Mesh Control…",
  "Probe" and "Select Tangent Faces"; each opens the PropertyManager with that face already in the
  selection box (`openEditor(e, pick)` already takes a pick). Right-drag still pans, so nothing is
  lost. Zero new chrome.

### 3. Tangent / angle propagation in selection

- **PrePoMax:** "Surface angle" and "Edge angle" selection modes (default 30°) grow a pick across
  neighbouring faces whose normals differ by less than the angle (`vtkSelectBy.SurfaceAngle`,
  `GeometrySurfaceAngle`; `FrmSelectItemSet` hides these behind a More/Less toggle).
- **SolidWorks users expect:** "Select Tangency" on a face's right-click menu; fillet chains and
  hole bores selected in one action.
- **Loadpath today:** `SelectionBox.tsx` takes clicks and names; `selection.ts` `suggest` offers
  feature names and "all N holes", but there is no geometric propagation. Contracts already carry
  face adjacency (`packages/contracts/src/geometry.ts` `adjacent`).
- **Change:** add "Select Tangent Faces" to the face context menu (rec. 2) and Alt+click in the
  viewport; resolve server-side as a selector (`tangent(face.12)`) so the selection survives a
  SolidCraft rebuild and agents get the same verb through `geometry.query`. No new mode switch in
  the PropertyManager.

### 4. Legend range control, one click deep

- **PrePoMax:** Legend settings: spectrum (CoolWarm, Rainbow, Turbo, Viridis…), discrete vs smooth,
  number of colours, min/max **Automatic/Manual**, and separate **min colour / max colour** for values
  below/above the manual range, optionally shown as swatches in the legend
  (`ViewLegendSettings.cs`, `vtkControl.cs` lookup table built with extra below/above entries).
  Animation adds "colour limits from current frame / all frames".
- **SolidWorks users expect:** Chart Options → "Defined" min/max, number of labels, "Show max/min
  annotation", and a "Specify colour for values above/below" option; they use a defined range to
  compare two design variants on the same scale.
- **Loadpath today:** `plot.ts` always auto-ranges (trusted min..max, FoS fixed by target). Bands
  and Turbo are view-dock toggles (`ViewToolbar.tsx`). The shader has an above-range colour
  (`uAbove`) but no below-range colour, and no user range.
- **Change:** clicking the legend header opens a popover: Range (Automatic | Defined min/max with
  unit input), Bands (Smooth | 6–14), Colormap. Show below/above swatches on the bar only when a
  defined range clips values. Persist per plot in the study file so a sweep or report uses the same
  scale (agents need this for `results.render` comparisons too). Move Turbo and Banded out of the
  view dock into this popover: that removes two always-visible buttons.

### 5. Agent parity: a dry-run selection preview with a ghost highlight

- **PrePoMax:** its agent skill makes `selection.preview()` the first habit: it resolves a selection
  and reports count, parts, bounding box and centroid **without recording anything**, because "a point
  pick takes the nearest entity, so a mistyped coordinate silently selects the wrong face".
  It also exposes `get_history` (the journal of exact calls a human made) and refuses with "Busy"
  while a dialog is open rather than racing the user.
- **SolidWorks users expect:** n/a; this is the agent persona (PRD O3, 80% eval success).
- **Loadpath today:** `geometry.query` returns faces with area/normal/centroid; the agent cursor
  (`AgentCursor.tsx`) highlights `agentFocus` faces. No explicit non-recording preview verb is
  documented in the PRD tool list.
- **Change:** make `geometry.query` (or a `selection.preview` command) the documented dry run:
  returns count, total area, bbox, centroid, and sets `agentFocus` so the user sees the ghost
  highlight before the agent commits. Add an eval in `evals/` where the wrong face is one coordinate
  away. Consider the "Busy" refusal while a PropertyManager is open on the same item.

### 6. Tree keyboard and status-icon conventions

- **PrePoMax:** in the tree, Enter edits (or creates on an empty folder), Delete deletes, **Space
  toggles hide/show or activate/deactivate**; clicking an item's status icon re-activates it.
  Inactive items are grey with an "unactive" icon; invalid items turn red and **their parent folder
  auto-expands** so the problem is never hidden (`ModelTree.cs` `SetNodeStatus`). Job items carry a
  status icon (OK / running / warning / no result).
- **SolidWorks users expect:** Suppress/Unsuppress from the right-click menu; warning triangles on
  bad items; folders open to show them.
- **Loadpath today:** `tree-keys.ts` handles arrows, Enter, F2, Delete. Suppress is menu-only.
  Warned items show a triangle, but a collapsed folder hides a lost item.
- **Change:** Space = Suppress/Unsuppress on the focused row (announce it with `aria-live`).
  When an item gains a warning (lost target after a SolidCraft rebuild), open its folder once.
  Both are behaviour, not chrome.

### 7. Rotate about the point under the cursor; SolidWorks mouse chords

- **PrePoMax:** middle-drag rotates about a rotation centre it can set from a pick and displays
  while rotating (`UpdateRotationCenterDisplay`); arrow keys rotate by a step; navigation
  sensitivities in settings.
- **SolidWorks users expect:** middle-drag rotate, Ctrl+middle pan, Shift+middle zoom, wheel zoom
  to cursor, and rotation about the clicked point (middle-click on a face sets it).
- **Loadpath today:** `Viewport.tsx` OrbitControls: LEFT and MIDDLE rotate, RIGHT pans, zoom to
  cursor; target fixed at the part centre (`CameraRig`).
- **Change:** keep left-drag rotate (trackpad users), add Ctrl+middle pan and Shift+middle zoom,
  and on pointer-down set the orbit target to the depth-picked point (GPU pick from
  `vtk-js-viewport.md` §1 gives the depth for free). Arrow keys orbit 15° when the canvas is focused.

### 8. Show where meshing failed, on the part

- **PrePoMax:** after a mesh, free edges and error elements are drawn as their own actors in a
  highlight colour (`Controller.cs` `_ErrorEdgeElements`, error node ids), and geometry parts with
  small features (slivers, short edges) get a distinct tree icon and are drawn in the secondary
  colour. Parts with free edges get a warning icon. "Preview Edge Mesh" shows seeds before meshing.
- **SolidWorks users expect:** "Mesh failed" with the failing faces highlighted and "Failure
  diagnostics" listing them.
- **Loadpath today:** solver/mesher failures surface as a run error (`RunControl.tsx`,
  `solver-calculix/src/runner.ts` takes the first `*ERROR` line). Faces are not highlighted.
- **Change:** have the mesher adapter return failing face/edge ids; show them with the existing
  `FaceState.preview` highlight while the problem row is hovered, and fold "small features found"
  into the Part row's warning with a "Simplify in SolidCraft" action. No new panel.

### 9. Keep the setup guide a checklist, not a wizard

- **PrePoMax:** an 8-page Advisor wizard (Introduction → Import → Mesh → Material → Analysis type →
  BCs → Loads → Run → Results), each page prose plus numbered option buttons
  (`Forms/00_Advisor/AdvisorCreator.cs`).
- **SolidWorks users expect:** Fixtures Advisor / External Loads Advisor, short and contextual.
- **Loadpath today:** `SetupGuide.tsx` lists the steps left; RunControl shows problems inline.
- **Change:** none structurally. Borrow only the one-line "why" each Advisor page gives (e.g. "A
  static study must be held so it can't move freely") as the description under each guide step.

### 10. Lower priority, palette-only

- **Measure** (PrePoMax Query: distance, angle, circle, area, bounding box, with base / deformed /
  delta): add as ⌘K commands that print into a transient popover; useful for Maya checking hole
  spacing, and for deflection between two points.
- **Animation style** (PrePoMax once / loop / swing, FPS): Loadpath's cosine loop is a swing
  already; add "Save animation" (GIF/WebM) to the report export later, not to the dock.
- **Status block** (PrePoMax: name, date, step, deformation scale in a viewport corner): Loadpath
  already folds deformation scale into the legend header. Keep it there.

## What not to copy

- Three separate trees by phase (Geometry / FE Model / Results). SolidWorks' single study tree is
  what Loadpath's users know and DESIGN.md fixes it.
- Node sets, element sets, CalculiX keyword names (DISP, S11, MISES) in the UI. Keep SolidWorks
  titles from `packages/viewport/src/fields.ts`.
- PropertyGrid forms with every parameter visible and a separate floating selection dialog. Keep the
  PropertyManager with progressive "Advanced" sections and the inline `SelectionBox`.
- Modal error boxes and a log window as the primary error surface.
- 40+ colour settings. Theme tokens cover it.
