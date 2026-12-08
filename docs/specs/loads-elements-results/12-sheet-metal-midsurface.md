# 12 · Shells from sheet-metal solids by mid-surface (SB-2)

Refines PARITY SB-2 (W5-shells). Effort **L**. Lane: elements, after 11.

## 1. Goal and user story

- **Maya**'s 1.5 mm bent bracket (10's offer) becomes a shell model when she clicks Use shells:
  her fixed bolt holes and the pressure on the flange stay where they were, the mesh is a fifth of
  the size, and the verdict says "as 1.5 mm shells".
- **An agent** sends `{"cmd": "body.idealise", "as": "shell"}` and gets back which setup items
  were remapped and any that could not be ("the pressure on the 1.5 mm edge of the flange has no
  shell face: it is now a line load on that edge").

## 2. Legacy vs Loadpath route

Legacy: the user runs a "mid-surface" tool in CAD or in the pre-processor, which may leave gaps at
bends and junctions; they then extend and trim surfaces by hand, assign thickness, and re-apply
every load and fixture because the faces changed.

Loadpath:

- **No general mid-surface tool**, honestly: Gmsh and OCC have none (Gmsh API reference; OCC has
  offset surfaces but not medial surfaces), and a general one is a research problem. Loadpath does
  the case 10 detects, **constant-thickness sheet** (twin faces everywhere), exactly.
- **Construction**: take one side of the sheet (the connected set of wall faces on one side),
  mesh it as 11 does, and move every node by t/2 along the inward normal. This is the exact
  mid-surface for planes, cylinders and cones (radius r → r ± t/2), which is what bent sheet is
  made of. Bend regions get the correct mid radius.
- **Alternative rejected**: keeping the side surface and writing `*SHELL SECTION, OFFSET=±0.5`.
  It is simpler, but ccx then expands the shell eccentrically, and results at bends are
  reported on the side surface; the node shift gives the true mid-surface and the same deck as 11.
- **Setup follows**: each wall face of either side maps to the shell face from its twin pair;
  an edge face (width t) maps to the shell edge; a hole's bore maps to the hole's edge loop. A
  bearing load on a bore becomes a bearing load on the hole's edge (distributed over the edge's
  half-circle, as on a solid, `cos` law along the edge).
- **When it cannot**: ribs, bosses, varying thickness, or twin coverage below 98 % fail with
  `MidSurfaceFailed` naming the place ("the boss at the top left is not sheet"). Stand-in: keep
  solid, or (open question) model sheet regions as shells and the rest as solid with 13's ties.

## 3. Contracts

No new command: `body.idealise {"as": "shell"}` (10). It creates one `shell` item (11) with the
detected thickness and `surface: "mid"`. Reply: `{ remapped: [{itemId, from, to}], unmapped:
[{itemId, reason}] }` in `ApplyResult.changes`. Error `MidSurfaceFailed { where: string }`.

## 4. Study file changes

v4 (10). The setup items keep their **solid** face selectors; the mapping to shell entities is
derived on every load (the same way directions are), so switching back to solid is lossless.

## 5. Mesher

`mesher-gmsh/python/midsurface.py`:

1. From 10's twin pairs, pick side A: start from the largest wall face, flood across shared
   edges to wall faces whose twin is on the other side (bend faces join side A through their
   inner or outer cylinder consistently). Faces reached are side A.
2. Mesh side A's faces with 11's settings (conforming, 8-node quads).
3. Move every node by −(t/2)·n̂ where n̂ is the surface normal pointing into the material, taken
   from the OCC face at the node's parametric position (`gmsh.model.getNormal`); on the shared
   edges of two faces the normals agree for tangent-continuous sheet (bends), and the node moves
   once.
4. Map: solid face id → (shell face id | shell edge id), written beside the mesh.

Holes: a hole through the sheet is a cylinder of length t whose twin test fails (it is an edge
face); it becomes the hole's edge loop on the shell. Fine.

Cost: one 2D mesh of half the surface; seconds.

## 6. Solver deck

Same as 11. Example difference: nodes are the shifted ones; `*SHELL SECTION` with the detected t.

## 7. Results, verdict and trust impact

- Results are shown on the solid's outer surfaces: the viewport draws the shell at ±t/2 and colours
  the two sides with the top and bottom layers, so the person sees their part, not a sheet.
- The `idealisation` check (10) compares against a coarse solid.
- Stress near holes within about one thickness is flagged in the verdict note when the peak is
  there ("the peak is at a hole edge, where a shell is least accurate"). This is the honest
  limit the offer already stated.

## 8. UI

10's offer button runs this. Unmapped items show as a warning row in setup naming the item and
the fix. No other new UI.

## 9. Verification

- **`bent-bracket-shell-vs-solid`**: a 1.5 mm, 90° bent bracket (made for the suite), fixed at two
  holes, end load: shell vs a fine solid (3 elements through thickness, converged): tip deflection
  within 3 %, bend stress within 5 %.
- **`cylinder-under-pressure`**: a thin closed tube from a solid STEP with t = R/20: hoop stress
  pR/t (thin-wall) ±1 %, and the mid-surface radius equals R_inner + t/2 exactly.
- Failure: a bracket with a boss gets `MidSurfaceFailed` naming it.

## 10. Tests

- `mesher-gmsh/test/midsurface.test.ts`: side A selection on a box-shaped bent sheet, a Z bend and
  a tube; node shift exact on plane and cylinder; mapping complete.
- `study/test/idealise-remap.test.ts`: every existing kind remaps or reports why not.
- Server: switch solid → shell → solid: identical solid result before and after.

## 11. Files touched and owned

`mesher-gmsh/python/midsurface.py` and wrapper, `study/src/idealise-remap.ts`, benchmark cases.

## 12. Dependencies and effort

After 11. **L** (the remapping of every kind is the bulk; each kind's file in 00 gains a
`toShell(target)` hook, written by this lane for the kinds that exist at the time and by later
kind lanes for their own).

## 13. Open questions

1. Mixed models (sheet regions as shells, a boss as solid, tied by 13): worth the extra effort
   (another **L**), or tell the person to keep such parts solid?
