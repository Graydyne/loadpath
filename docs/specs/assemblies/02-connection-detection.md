# 02 · Finding how the bodies meet, and proposing a connection for each pair

PARITY rows: the detection half of **CN-1** to **CN-5**; the `FreeBody` rewrite. PRD: H5, H9,
M3, principle 1 ("never silently wrong") and principle 5 (geometry in words). Wave 2, W2-bodies
(second half).

## 1. Goal and user story

- **Maya** imports a gearbox cover assembly. Before she does anything, the Connections folder
  shows what Loadpath found, one line each, with the reason:
  - "Bonded: the cover and the housing touch over 3,400 mm² of flat face."
  - "Proposed contact: the shaft sits in the bearing bore with 0.03 mm clearance all round, so it
    can push but not pull." Confirm · Change
  - "Proposed press fit: the dowel is 0.012 mm larger than its hole." Confirm · Change
  - "Proposed bolt: four holes in the cover line up with four in the housing." Confirm · Change
    (spec 08)
    She confirms three and changes the dowel to bonded. Nothing she did not see is assumed.
- **The agent** imports the same file. The `geometry_import` reply ends with "3 bodies, 4
  connections found (1 bonded, 3 proposed): run study_check for the list". `study_check` lists
  each proposal as a warning or error with a `Fix:` line holding the `contact.set` (or
  `connector.add`) command, so the agent confirms with one `study_apply` of the fixes it agrees
  with, and tells the user which ones it changed and why.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                                                                                                       | Loadpath                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A global contact default (bonded everywhere) plus manual contact sets the user authors face by face. Ansys auto-detects pairs within a tolerance slider but makes every pair the same kind and leaves the user to find which ones are wrong. | Every pair is found from the B-rep with OpenCASCADE distance queries and classified by its geometry (coplanar faces, coaxial cylinders, point or line contact, overlap). Each gets a proposed kind with a reason in words. People and agents confirm or change; they do not author. |
| A gap slightly above the tolerance leaves a body floating; the solver reports a singular matrix or, worse, a rigid-body warning buried in a log.                                                                                             | A near pair outside the tolerance is still listed ("0.6 mm apart, too far to bond without saying so"), and `FreeBody` names the path that is missing in the connection graph.                                                                                                       |
| Overlapping bodies are fused or meshed as interpenetrating.                                                                                                                                                                                  | Overlap is measured and classified: a coaxial overlap of a few microns is a press fit; anything else is refused with `BodiesOverlap`, naming both bodies and the overlap volume.                                                                                                    |

The rule this follows: the language model (or the person) decides, deterministic code finds
and checks (PARITY wave A). The detector is never a learned model.

## 3. Contracts

```ts
// geometry.ts: produced by the mesher on import, part of GeometryIndex
export const INTERFACE_SHAPES = [
  "coincident",
  "parallelGap",
  "coaxial",
  "point",
  "line",
  "overlap",
] as const
export const InterfaceSchema = Schema.Struct({
  id: Schema.String, // "i1": stable for one file, ordered by area
  bodies: Schema.Tuple([BodyIdSchema, BodyIdSchema]),
  faces: Schema.Tuple([Schema.Array(FaceIdSchema), Schema.Array(FaceIdSchema)]),
  shape: Schema.Literals(INTERFACE_SHAPES),
  distance: Schema.Finite, // mm; 0 when touching, negative depth when overlapping
  area: Schema.Finite, // mm² of the facing region (0 for point and line)
  axis: Schema.optionalKey(AxisSchema), // coaxial: the shared axis
  radialGap: Schema.optionalKey(Schema.Finite), // coaxial: bore radius − shaft radius
})
```

```ts
// snapshot.ts: derived each time from the index and the study, never stored
export const ConnectionViewSchema = Schema.Struct({
  interface: Schema.String, // "i1"
  between: Schema.Tuple([Schema.String, Schema.String]), // body words
  status: Schema.Literals(["default", "proposed", "set", "unconfirmed"]),
  kind: Schema.NullOr(Schema.Literals(CONTACT_KINDS)), // null while unconfirmed
  proposal: Schema.NullOr(SuggestedFixSchema), // the command a confirm sends
  reason: Schema.String, // one plain sentence
  item: Schema.NullOr(ItemIdSchema), // the contact item that set it
})
// StudySnapshot gains `connections: ConnectionView[]`
```

Commands: `contact.set` (schema in spec 00). This spec implements `kind: "bonded"` on touching
or tied pairs and `kind: "free"` at the study level (the mesh and solver work for `free` is
spec 04, for gaps spec 03). The `between` targets are re-matched like any target. Setting a
pair again replaces its item (one item per interface); `item.remove` returns the pair to its
default. A `between` whose sides share no interface is refused with `NoInterface`, which lists
the interfaces the two sides do have with other bodies.

`geometry.query {query: {kind: "interface"}}` lists interfaces in words (and is how the app's
"Find connections" and the agent see them without a new tool).

## 4. Study model and file format

No new stored state beyond contact items (spec 00 shells). Proposals are derived, like
features: `packages/study/src/connections.ts` exports

```ts
export const connectionsOf = (study: Study, geometry: LoadedGeometry): readonly Connection[]
export const connectionGraph = (study: Study, geometry: LoadedGeometry): ConnectionGraph // bodies, edges by kind
```

**Default policy** (what solves with no confirmation), chosen so every existing study and
benchmark runs as before:

| Interface shape                                    | Default | Status                                                          | Reason sentence (example)                                                              |
| -------------------------------------------------- | ------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `coincident`, planar or any non-coaxial            | bonded  | `default`                                                       | "touch over 1,200 mm² of flat face, so they are bonded as if glued or welded"          |
| `coincident`, coaxial cylinders (a pin in a bore)  | bonded  | `proposed` (warning `ConnectionProposed`, proposing contact)    | "the pin fills the hole exactly; bonded, so it cannot turn. Set contact if it should." |
| `parallelGap` within the tolerance                 | none    | `unconfirmed` (error `ConnectionUnconfirmed`, proposing bonded) | "0.1 mm apart over 800 mm²: bond across the gap?"                                      |
| `coaxial` with clearance within the tolerance      | none    | `unconfirmed`, proposing contact                                | "0.03 mm clearance all round: contact, so it can push but not pull"                    |
| `point` or `line`                                  | none    | `unconfirmed`, proposing contact                                | "touch at a point; bonding a point would make a singular joint"                        |
| `overlap`, coaxial, depth ≤ 1% of the radius       | none    | `unconfirmed`, proposing shrink fit                             | "the dowel is 0.012 mm larger than its hole: a press fit"                              |
| `overlap`, otherwise                               | none    | error `BodiesOverlap`                                           | "share 340 mm³: the CAD has two parts in one place"                                    |
| Coaxial holes through two or more bodies (spec 08) | none    | `proposed`, proposing a bolt                                    | "four holes in the cover line up with four in the housing"                             |

`ConnectionUnconfirmed` blocks `study.run` (principle 1); a v3 study whose bodies only touch
keeps running unchanged. A v3 study whose CAD had an overlap now refuses with `BodiesOverlap`,
where it used to fuse silently; its fix offers `contact.set {kind: "bonded"}` to keep the old
behaviour on purpose (as a tie, spec 03) or shrink fit when the shape allows it. The history
sentence of that confirmation says it.

**Tolerance.** Reach for proposals: `max(0.05 mm, 0.002 × assembly diagonal)`. Pairs farther
apart than that but within 5× are listed as "near, not connected" in `study.check` intent
lines, so a person sees a gap that is probably a modelling slip. The tolerance is not a
command field (no knob); a pair beyond it can still be bonded on purpose by naming it in
`contact.set`, and spec 03's `TieGapTooLarge` then warns with the distance.

**`FreeBody` reads the graph.** A body is held when a path of bonded, contact, shrink-fit or
connector edges reaches a supported body. The fix names the missing edge first ("The bolt is
not connected to anything: confirm the proposed bolt, or add a support"), then a support.
A body held only through contact gets `ContactUnheldBody` (warning; spec 05 adds the
stabilisation it needs).

## 5. Mesher: detection

New helper `packages/mesher-gmsh/python/interfaces.py`, called by `import_step.py` after
`load_step` (so it sees fragmented touching bodies and unfragmented overlapping ones, spec 01):

1. **Coincident faces**: a face whose `gmsh.model.getAdjacencies(2, s)` upward list has two
   volumes is shared; group shared faces by body pair. Classify coaxial when every face of the
   group is a cylinder with one axis (`FaceInfo.axis`, already computed).
2. **Body pairs within reach**: for every pair of bodies whose bounding boxes, grown by 5× the
   tolerance, intersect, `gmsh.model.occ.getDistance(3, a, 3, b)` (Gmsh 4.15.2: returns the
   distance and both closest points; negative means failure, which is logged and treated as
   unknown, never as touching).
3. **Face pairs**: within a reachable body pair, for faces whose grown boxes intersect,
   `occ.getDistance(2, fa, 2, fb)`. Pairs within reach are classified:
   - two planes with opposite normals within 2°: `parallelGap`, area = the overlap of their
     outlines projected on the plane (the same polygon overlap `thin-walls.ts` uses);
   - two cylinders with axes within 0.5° and 0.01 mm: `coaxial`, `radialGap` from the radii;
   - otherwise, sample: the closest points are the contact; area ≈ 0 means `point` (both curved
     the same way at the point) or `line`.
4. **Overlaps** come from spec 01's fragment map. Depth for coaxial pairs is `rShaft − rBore`
   from the B-rep radii (exact), not from the mesh.
5. Budget: pairs are pruned by box first; a 50-body assembly was the design point. Over a time
   budget (10 s) the helper stops, reports the interfaces it found and `complete: false`, and
   `study.check` warns that some pairs were not checked, naming the bodies.

Output is deterministic: interfaces sorted by body pair then area. `GeometryIndex.interfaces`
is part of the import reply and the snapshot's geometry.

## 6. Solver deck

None of its own: a bonded coincident pair is today's shared nodes. Specs 03 to 06 write the
decks for the other kinds.

## 7. Results and verdict

- The verdict's notes say how bodies were joined when any default applied: "The cover and
  housing are bonded where they touch." (one sentence for all defaults).
- The report's setup section lists every connection with its reason and who confirmed it
  (`createdBy`), so "set up by agent" applies to connections as to loads.
- `intent` lines (WA-intent) list connections after the material line; `expect` gains
  `connections: { between: [Selector, Selector]; kind: ContactKind }[]`, compared by the
  interface each resolves to, with mismatch problem `ConnectionMismatch` ("The request bolts
  the cover to the housing; the setup bonds them.").

## 8. UI

- **Tree**: Connections folder after Parts. One row per interface, in words; set rows carry the
  author glyph. Proposed rows read "Proposed contact: …" with two text actions, Confirm and
  Change, on hover or selection (no pills, no badges; DESIGN hard rules). Unconfirmed rows carry
  the warning triangle. "Confirm all proposed" lives in the folder's `…` menu and sends one
  `study.apply` of the proposals' commands.
- **Inspector** (Contact panel): kind cards Bonded, Free, Contact, Shrink fit (contact and
  shrink fit disabled with the reason until specs 05 and 06 land); the two sides as chips; the
  reason sentence under the title as the panel's description; friction and interference appear
  only for the kinds that take them.
- **Viewport**: selecting a connection tints its two sides in two shades of a new neutral
  `--connection` token (viewport tokens, with its contrast floor in
  `packages/viewport/test/contrast-floors.test.ts`), dims the other bodies, and for a gap draws
  the closest-points segment with its length ("0.10 mm").
- **Setup guide**: an unconfirmed connection is a setup step ("Confirm how 3 pairs meet").

## 9. Verification

Detection is geometry, so its benchmark is a labelled corpus, not a closed form:
`benchmarks/src/interfaces.ts` runs `examples/make_parts.py` assemblies (new: `cover-housing`
with a coaxial shaft and clearance, `dowel-press` with 0.012 mm interference, `ball-on-plate`,
`gap-plates` 0.1 mm apart, `overlap-blocks`) and checks every interface's shape, distance (to
1e-6 mm for exact B-rep cases) and proposed kind. Reported in `benchmarks/REPORT.md` as
"interfaces found and classified: n of n".

## 10. Tests and the guard

- Mesher (`packages/mesher-gmsh/test/interfaces.test.ts`): each corpus assembly; a failed
  `getDistance` is unknown, not touching; the 10 s budget reports `complete: false`.
- Study (`packages/study/test/connections.test.ts`): the default table, row by row; `FreeBody`
  on a graph with a missing edge names it; `contact.set` replaces, `item.remove` restores the
  default; `NoInterface` lists the real interfaces.
- Server: `run-check-agree.test.ts` cases for `ConnectionUnconfirmed`, `BodiesOverlap`,
  `NoInterface`.
- MCP: `study_check` prints each proposal with its `Fix:` line; total tool size unchanged
  (no new tool; the `"interface"` and `"body"` query kinds add under 30 characters).
- Evals: `evals/tasks/assembly-confirm.json` (the agent confirms the right proposals and
  changes the dowel per the request).
- **Guard (the bug class: a connection nobody chose).** `packages/study/test/connections.test.ts`
  asserts that every interface of every corpus assembly is either `default` with a reason,
  `set` by an item, or blocks the run; a property test over random box assemblies checks that no
  overlap reaches the solver without a shrink-fit or bonded item.

## 11. Files touched and owned

Owns: `packages/mesher-gmsh/python/interfaces.py` (new), the interface part of
`import_step.py` (one call), `packages/mesher-gmsh/src/schema.ts` (interfaces);
`packages/contracts/src/geometry.ts` (`InterfaceSchema`), `snapshot.ts` (`connections`),
`intent.ts` (`expect.connections`); `packages/study/src/connections.ts` (new), `checks.ts`
(`FreeBody`, connection problems), `apply.ts` (`contact.set` handler), `describe.ts`
(sentences), `intent.ts`, `expect.ts`; `apps/web` Connections folder, Contact panel shell;
`packages/viewport/src/tokens.ts` (`connection`); `benchmarks/src/interfaces.ts`; corpus parts in
`examples/make_parts.py`; `evals/tasks/assembly-confirm.json`.

## 12. Dependencies and effort

Depends on 00 and 01. Blocks 03, 04, 05, 06 and the bolt proposals of 08. Effort **M**.

## 13. Open questions

- Should touching faces stay bonded by default (compatible with every study today, but a choice
  the user did not make), or should every pair in a new multi-body import start as proposed?
  This plan keeps bonded by default with a visible reason and asks the founder to confirm.
- The proposal reach `max(0.05 mm, 0.002 × diagonal)` is a starting value. Should it be shown
  in settings, or stay a fixed rule that `TieGapTooLarge` explains?
