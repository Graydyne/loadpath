# build123d: selecting and grouping topology, for feature names

Source: [gumyr/build123d](https://github.com/gumyr/build123d) (Apache-2.0), read at commit
`1b820007` (2026-12-04): `src/build123d/topology/shape_core.py` (`ShapeList.filter_by`,
`filter_by_position`, `filter_by_value`, `group_by`, `GroupBy`, `sort_by`, `topo_distance_to`),
`build_enums.py` (`GeomType`, `Convexity`, `Select`), `topology/two_d.py` (`Face.convexity`,
`is_circular_concave`), `topology/one_d.py` (`Edge.convexity`), `build_common.py`
(`PolarLocations`, `GridLocations`) and `docs/how_to/topology_selection.rst`.

Ideas only: no build123d code is copied. Loadpath already has every face's surface type, normal
or axis, radius, convexity and neighbours from the Gmsh/OCC import (`GeometryIndex`), so the
ideas were rebuilt on that in TypeScript.

## The problem it solves for Loadpath

Loadpath named faces by plates and by rank along an axis. On the robot arm link sample that gave
"the 10th hole from the left in the plate" for a bolt hole, "the R20 mm fillet at (178.5, −15.49, 0) mm" for the weakest spot and "the edge of the 14th hole from the left on the underside of the
plate" in the mesh check. Nothing grouped the 8 bolt holes, and nothing knew the part has bosses,
bores or pockets. The namer had no idea of a feature beyond a hole.

## What build123d does

1. **Three kinds of criteria, kept apart** (`topology_selection.rst`): what a feature is (its
   surface type, radius, area, direction: `filter_by(GeomType)`, `filter_by(Axis)`,
   `filter_by_value(Face.radius, r)`), how it sits in its shape (a relation, not a property:
   `Convexity`, neighbours, `topo_distance_to`) and when it was made (`Select.LAST`, `NEW`).
2. **Group, then sort the groups** (`group_by` returns a `GroupBy` of `ShapeList`s keyed by a
   rounded measure, `tol_digits`): "the edges of the smallest faces" is
   `faces().group_by(Face.area)[0].edges()`. Grouping by a rounded key is what makes "the holes of
   one size" a set rather than a list.
3. **Convexity of a face or an edge relative to its solid** (`Convexity.CONVEX`, `CONCAVE`,
   `SMOOTH`, `SADDLE`): a hole is a concave cylinder, a boss a convex one, a fillet seam smooth.
4. **Rings by topological distance** (`group_by(topo_distance_to(face))`): ring 0 is the face,
   ring 1 its neighbours, and so on. "The faces that touch the floor, and the next ring" is how a
   pocket's walls are reached from its floor.
5. **Patterns are made, not found**: `PolarLocations(radius, count, start_angle, angular_range)`
   and `GridLocations` place features on a circle or grid. Recognition is the inverse: equal
   holes, at one radius from an axis, at equal angles (a partial arc leaves one larger gap).
6. **Positional indexing** (`sort_by(Axis.X)[-1]`, `group_by(Axis.Z)[-1]`) for picking one
   feature in a script.

## What Loadpath takes

| build123d idea                           | Loadpath                                                                                                                                                                                                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Group by radius, filter by parallel axis | `packages/study/src/recognise.ts` `findPatterns`: holes of one radius on parallel axes form a candidate set before any pattern test.                                                                                                                 |
| `PolarLocations`, inverted               | `circle` in `recognise.ts`: equal distance from an axis and evenly spaced angles (one longer gap allowed, as `angular_range` < 360 leaves). Anchored on a boss when one is at the centre: "the 8 bolt holes around the large bore".                  |
| `GridLocations` in one row, inverted     | `row` in `recognise.ts`: collinear and evenly spaced, three or more.                                                                                                                                                                                 |
| `Convexity` of faces                     | Bosses are convex cylinders on an axis covering most of a turn; bores are the concave cylinders on the same axis (`findBosses`). Fillets are concave cylinders and tori between features; rounded edges convex.                                      |
| `topo_distance_to` rings                 | `pocketFrom` in `recognise.ts`: breadth-first from a flat floor, through faces that stay above the floor, stopping at flat faces facing the same way (the rim). A pocket when only rim and holes lie around it and its walls close around the floor. |
| Relations, not properties                | Fillets are named by what their neighbours belong to, not where they are: `face-roles.ts` `blendWords` ("the R20 mm fillet where the beam meets the small boss"); chamfers by the most specific face they break.                                     |
| Group keys round to a tolerance          | Every comparison uses one length tolerance from the part's diagonal (`1e-3 × diagonal`), as `group_by` rounds keys with `tol_digits`.                                                                                                                |

Names come from `packages/study/src/group-words.ts` (bosses, bores, patterns, pockets) and
`face-roles.ts` (each face's role), assembled in `places.ts`, which every surface reads: the UI
hover label and view menu, agent replies (`featureHandles` adds "(bolts1)"), the weakest spot and
error-estimate text (`apps/server/src/pipeline/regions.ts`) and mesh-failure messages
(`mesh-failure.ts`). Groups are targets: `resolve.ts` resolves `"bolts1"`, `"bolts1[0]"` and
`"pocket2"`, and `geometry.query` with no target lists them with their words.

## What Loadpath does not take

- **Positional indexing as a name.** `sort_by(Axis.X)[-1]` is fine in a script that rebuilds the
  part; as a name it is "the 10th hole from the left", which changes meaning when a hole is
  added and says nothing about what the hole is for. Loadpath keeps rank words only for holes in
  no pattern, and a guard test (`packages/study/test/feature-names.test.ts`) fails if a part with
  a recognised pattern says "Nth from the left" or a recognised feature falls back to coordinates.
- **Operator shorthand** (`>`, `>>`, `|`). Agents write JSON selectors; terse operators are a
  second syntax to learn for no gain. CadQuery-style strings already cover the terse case
  (`selector-grammar.ts`).
- **`Select.LAST` / `NEW`.** STEP carries no build history; a selector based on history would
  not survive re-import. Loadpath re-matches by fingerprint instead (`rematch.ts`).
- **The OCC calls themselves** (`BRepLProp_SLProps`, `TopExp.MapShapesAndAncestors`). Convexity
  and adjacency are computed once in the import helper and carried in `FaceInfo`; the namer works
  from that, in the browser as well as the server.
- **Free-form keys** (`group_by(callable)`). Loadpath's groups are a fixed set of engineering
  features with fixed words, so names stay the same across sessions and agents.

## Choices made for the words

- Two bosses of different size are "the large boss" and "the small boss"; their bores "the large
  bore" and "the small bore". Geometry cannot tell which end of a link is the root; size can.
- A bolt hole is said by its clock position around its bore, seen along the axis (from above for a
  vertical axis, from the front for Y, from +X for X): "the bolt hole at 2 o'clock around the
  large bore". When two holes would share an hour, "bolt hole 3 of 8".
- A pocket is said from its nearest boss: "the pocket next to the large boss", "the 2nd pocket
  from the small boss".
- Fillets that read the same are told apart by place: "the front R20 mm fillet between the beam
  and the small boss". Pieces of one fillet (faces that touch) stay one name.
- A chamfer is said once, by the most specific face it breaks (a hole, else a fillet, else the
  largest): "the upper chamfer along the front R20 mm fillet where the beam meets the small
  boss". A second place is added only when the first would name more than three chamfers.
- A single plate three times longer than wide is "the beam"; its long faces are its sides.
