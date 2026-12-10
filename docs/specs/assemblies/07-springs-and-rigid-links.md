# 07 · Connectors: the shared core, springs and rigid links

PARITY rows: **CN-10** (spring) and **CN-11** (rigid link), plus the connector core that bolts
(08, 09) and pins (10) stand on. The bearing connector (CN-13) and linkage rod (CN-12) reuse this
core and are out of this spec's scope. PRD: M9 ext, H5 ext. Wave 2, W2-connect.

## 1. Goal and user story

- **Maya** mounts a sensor box on rubber isolators. She adds a Spring between the box's foot and
  the frame's pad, 120 N/mm axial and 40 N/mm shear. After the run the Connectors table says
  "Spring-1: 85 N axial, 12 N shear, stretched 0.71 mm", and the box's deflection matches her
  hand calculation.
- **Maya** also ties two cantilever tips with a rigid link; the link's force and moment appear
  in the same table.
- **The agent** sends `connector.add {kind: "spring", from: "Box.foot", to: "Frame.pad",
axial: "120 N/mm", shear: "40 N/mm"}` and reads the forces from `results_summary`, which lists
  connectors like reactions.

## 2. Legacy vs Loadpath route

| Legacy                                                                                                                                                             | Loadpath                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connector ends are "rigid" or "distributed" couplings picked per end, and their meaning differs between tools; forces are a separate list tool the user must open. | Every connector end is a **rigid spider** written by Loadpath as linear equations (the linearised kinematic coupling); its stiffening is local to the faces picked, said in the panel, and its edge is treated as a boundary by the singularity check. Forces are in the summary, every run. |
| Spring stiffness in the wrong unit is accepted as a bare number.                                                                                                   | Stiffness is a unit-checked quantity ("120 N/mm", "2 kN/mm", "500 lbf/in").                                                                                                                                                                                                                  |

**What CalculiX cannot do, and what stands in.** A flexible (distributing) end that a spring can
pull on does not exist in the form PARITY assumed: with `*COUPLING` + `*DISTRIBUTING` "no
kinematic relations are created between the reference node and the coupling surface … the
displacements at the reference node remain zero" (manual §7.41), so nothing attached to that
node moves. `*DISTRIBUTING COUPLING` (DCOUP3D) does give a moving node, for translations only,
and the manual advises "not to include more than maybe 50 nodes" (§7.42) because each direction
becomes one dense equation. CalculiX's own kinematic coupling and `*RIGID BODY` are nonlinear
MPCs with internal rotation nodes. Loadpath therefore writes its own **linear rigid spider**:
for each face node i, the equations u_i = u_R + θ_R × (x_i − x_R) in the chosen directions, where
R is a reference node and Θ a plain node whose three translations carry θ_R. These are ordinary
`*EQUATION` cards (as `constraints.ts` already writes for supports), exact for small
displacements, deterministic, and they give every connector end plain nodes whose
displacements and rotations ccx prints. A flexible end (RBE3-like) remains future work, listed
in open questions.

## 3. Contracts

`connector.add {kind: "spring" | "rigid"}` (schemas in spec 00). Spring stiffness fields:
`axial` (required), `shear`, `bending`, `torsion` (optional; omitted means none in that
direction, and a spring with none in some direction can leave the bodies free, which the
rigid-body check reports). The spring's axis is the line between the two ends' centroids; when
they coincide (two parallel faces in contact, the isolator case) the axis is the faces' shared
normal, and when that is ambiguous the command is refused with `InvalidCommand` naming why.

Results:

```ts
// results.ts, static member
connectors: {
  itemId: string
  name: string
  kind: ConnectorKind
  force: Vec3 // N, global, acting on the "to" side
  moment: Vec3 // N·mm, about the connector's centre
  axial: number // N, + in tension
  shear: number // N, magnitude
  stretch: number | null // mm, springs only
  safetyFactor: number | null // bolts and pins (specs 08, 10)
}
;[]
// quality.checks gains id "connectors": every connector's two ends balance (force in = force out)
```

`results.probe {at: "connector-2"}` returns that connector's row. `results.render` draws
connector glyphs on every plot (the setup key lists them).

## 4. Study model and file format

Connector items (spec 00 shells) store the command and one `Target` per face list (`from`,
`to`, or each of `faces`), re-matched on re-import like supports. Nothing else is stored.

## 5. Mesher

Nothing new; connector faces are ordinary faces. A connector end on part of a face uses a patch
(`{patch: …}` targets, already imprinted by `imprint.py`), so a small isolator pad on a large
face does not make the whole face rigid.

## 6. Solver deck

`packages/solver-calculix/src/connectors/`:

- `nodes.ts`: one allocator for extra nodes (reference, rotation, midpoint, pretension), numbered
  after the mesh nodes, shared with the loads spec's rigid remote load (README interface I6).
- `spider.ts`:

  ```ts
  export interface Spider {
    readonly nodes: readonly number[]     // face nodes (dependent)
    readonly ref: number; readonly rot: number   // allocated nodes: translation, rotation
    readonly dofs: "all" | { readonly radialAxial: Axis }   // pins use radial + axial only
  }
  export const spiderEquations = (s: Spider, coords: Float64Array): readonly Equation[]
  ```

  Each face node gives three equations (or two for radial-and-axial), with the face node's dof
  as the dependent first term, so a face node may not already be dependent in a support's
  equation, a tie's slave surface or another spider: the request builder refuses that with
  `ConnectorOnSupportedFace` before ccx sees it.

- `table.ts`: `CONNECTOR_DECK: { readonly [K in ConnectorKind]: ConnectorWriter<K> }`. This spec
  fills `spring` and `rigid`; `bolt` and `pin` are stub entries that the request builder never
  reaches (the study refuses them with `ConnectionNotAvailable` until specs 08 and 10 replace
  the stubs in their own files, `bolt.ts` and `pin.ts`).
- **Spring**: two spiders (`from`, `to`). Between their reference nodes, SPRING2 elements on
  dofs 1, 2, 3 with `*SPRING, ELSET=…, ORIENTATION=…` so the local axes are the spring's axial
  and two shear directions; between their rotation nodes, SPRING2 elements on dofs 1, 2, 3 for
  bending and torsion (the rotation nodes' translations are rotations). Spike
  `spring-plain-nodes` **passed** exactly on both ccx builds (a block held only by such springs on
  axes turned 45°: 0.3 and −0.2 mm, 7.5e-4 and −2.5e-4 rad, all to the printed digit;
  `benchmarks/spikes/assemblies/spring-plain-nodes/`). Real numbers carry a decimal point
  (the `*SPRING` reader tells dofs from stiffness by it, §7.121); `num()` already writes
  exponent form.
- **Rigid link**: one spider over every face of `faces` (one reference and one rotation node).

```text
** Spring-1: from the box's foot (spider R=50001, Θ=50002) to the frame's pad (R=50003, Θ=50004)
*NODE
50001, 0.00000000000e+00, 0.00000000000e+00, 1.20000000000e+01
…
*EQUATION
4
812, 1, 1., 50001, 1, -1., 50002, 2, -3.5e+00, 50002, 3, 2.1e+00
** (one equation per face node and direction: u_i - u_R - θ × r = 0)
…
*ORIENTATION, NAME=OS1, SYSTEM=RECTANGULAR
0., 0., 1., 1., 0., 0.
*ELEMENT, TYPE=SPRING2, ELSET=ES1A
60001, 50001, 50003
*SPRING, ELSET=ES1A, ORIENTATION=OS1
1, 1
1.20000000000e+02
*ELEMENT, TYPE=SPRING2, ELSET=ES1S
60002, 50001, 50003
60003, 50001, 50003
*SPRING, ELSET=ES1S, ORIENTATION=OS1
… (shear on local 2 and 3)
*NODE PRINT, NSET=NCONN
U
```

Connector forces are computed by Loadpath from the printed displacements of the reference and
rotation nodes and the stiffness it wrote (springs: k · relative displacement; rigid links: the
nodal internal forces of the spider faces' elements, as for `bodyBalance`), never by asking ccx
for RF at a reference node, which the manual says "does not work" for coupling reference nodes
(§7.80).

## 7. Results and verdict

- **`connectors` check**: for each connector the force its two ends transmit is equal and
  opposite within 0.1% (pass), 1% (warn), else fail. `bodyBalance` counts connector forces on
  each body.
- **Singularity**: spider faces are boundaries for the singularity classifier ("the edge of
  Spring-1's pad, which Loadpath holds rigid"), so a peak at a rigid spider's edge is excluded
  and explained, not reported.
- Verdict notes: "Spring-1 carries 85 N." When a spider covers a large face (over 25% of its
  body's area), a note: "Spring-1 holds the whole top of the box rigid, which stiffens it; pick a
  smaller pad to avoid that."
- Rigid-body check: springs and rigid links are edges of the connection graph (spec 02) and add
  their stiff directions to the support-rank check per connected group.

## 8. UI

- Tree: a **Connectors** folder after Connections; rows "Spring-1 · 120 N/mm between the box's
  foot and the frame's pad".
- Inspector: Connector panel with kind cards (Spring, Rigid link, Bolt, Pin; bolt and pin
  disabled until their specs land); two selection boxes for spring ends; stiffness fields with
  units; one line under the ends: "Each end is held rigid over the faces you pick."
- Viewport glyphs (new entries in `packages/viewport`, drawn by the app and headless renderer
  alike): a spring is a zigzag between the two centroids with short spokes to the face; a rigid
  link is straight spokes to a dot. Glyph colour is a new `--connector` token with its contrast
  floor.
- Verdict details: the Connectors table (name, axial, shear, moment, stretch).

## 9. Verification

| Case                         | Setup                                                                                                            | Reference                                                                                                                                                 | Tolerance |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `bar-spring-series`          | `split-bar-free` halves joined by an axial spring k = 5 kN/mm between the gap faces, root held, 10 kN at the end | δ = F/k + FL/(AE) (series springs)                                                                                                                        | 1%        |
| `two-cantilevers-rigid-link` | Two identical cantilevers side by side, tips joined by a rigid link, F at the link                               | Each carries F/2 with the same tip rotation: δ = (F/2) L³/(3EI) (Timoshenko and Gere, cantilever with end load); link moment from the equal tip rotations | 2%        |
| `spring-torsion`             | Two discs joined by a spring with torsion 1 kN·m/rad, torque by two opposite remote forces                       | θ = T / k_t                                                                                                                                               | 1%        |

## 10. Tests and the guard

- Solver (`packages/solver-calculix/test/connectors.test.ts`): spider equations reproduce a rigid
  translation and a small rotation exactly; spring deck text; forces from displacements.
- Study: a connector end on a supported face is refused with `ConnectorOnSupportedFace`; a
  spring with coincident centroids and two normals is refused with words.
- Server: series spring, rigid link, `connectors` check, singularity exclusion at a spider edge.
- Web: agent parity for the Connector panel.
- **Guard (the bug class: a node constrained twice).** `packages/solver-calculix/src/dependents.ts`
  builds the set of dependent dofs from supports, ties, spiders and pretension cuts before any
  deck is written and returns `BadRequest` on a repeat; every writer goes through it (a source
  test forbids `*EQUATION` text outside `equations.ts`).

## 11. Files touched and owned

Owns: `packages/solver-calculix/src/connectors/` (`nodes.ts`, `spider.ts`, `table.ts`,
`spring.ts`, `rigid.ts`, stub `bolt.ts` and `pin.ts` that 08 and 10 take over),
`dependents.ts`, `equations.ts` (moves the equation writer out of `deck.ts`); the connector
mapping in `apps/server/src/pipeline/connectors.ts` (new) with one call from `request.ts`; the
`connectors` check and summary rows in `summary.ts` and contracts `results.ts`; the connector
glyphs in `packages/viewport/src/connector-glyphs.ts` (new) and the token; the Connectors
folder and panel in `apps/web`; the three benchmark cases.

## 12. Dependencies and effort

Depends on 00 (spike `spring-plain-nodes`, passed), 01. Parallel with 02 to 05. Blocks 08, 09, 10.
Effort **M**.

## 13. Open questions

- A flexible (distributing) connector end: CalculiX's DCOUP3D is limited to translations and
  about 50 nodes. Is a rigid spider on a picked pad acceptable for every connector in the first
  release, with the stiffening note, or should flexible ends be built as Loadpath equations over
  a sampled subset of nodes?

## Built (M2, 2026-12-10)

Built as specified, with these differences:

- **Both spring spiders are referenced at the spring's centre** (the midpoint of the two ends'
  centroids), not each at its own face: a SPRING2 across two points apart makes an unbalanced
  couple under shear, which the equilibrium check would catch. A spider is rigid, so where its
  reference sits changes nothing else.
- **Connector forces for every kind come from ccx's RF at the spider's face nodes** (less any
  load there), the force each body actually receives. A spring's stiffness times its printed
  motion is the cross-check inside the `connectors` check (to the 7 digits ccx prints), not the
  reported force.
- **A spider leaves out nodes a support already holds** (a pad's edge on a held face), instead of
  refusing; `ConnectorOnSupportedFace` is for whole faces, and `dependents.ts` refuses whatever is
  left over.
- **Rigid-body check**: bodies a spring holds in only some directions are solved together with the
  spring's directions as coupling rows, so a spring without shear stiffness is refused before ccx
  runs, naming the free motion.
- **Connectors solve in static studies only** in this build; any other type is a study.check error.
- Viewport glyphs and the `--connector` token are not built; the tree, panel and result rows are.

Benchmarks (product path, `bun run bench`): `bar-spring-series` −0.01% (spring force exact),
`two-cantilevers-rigid-link` −0.71% tip deflection, link force −0.001%, `spring-torsion` +0.06%.
