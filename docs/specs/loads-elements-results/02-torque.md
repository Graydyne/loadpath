# 02 · Torque on a face (LD-2)

Refines PARITY LD-2 (W4-loads). Effort **S**. Lane: loads.

## 1. Goal and user story

- **Maya** checks a drive shaft's keyway. She picks the shaft's end face, chooses Torque, types
  "35 N·m", and the arrow ring appears around the shaft's own axis. She never types an axis.
- **An agent** told "the motor applies 35 N·m to the hub bore" sends one command:
  `{"cmd": "load.add", "kind": "torque", "target": "hole1", "value": "35 N*m"}` and the axis is
  the bore's. If the target has no single axis, the reply says so and names the fix.

## 2. Legacy vs Loadpath route

Legacy: the user selects faces, then must pick an axis entity (a cylindrical face, an edge or a
reference axis they create first), set the direction by right-hand rule with a flip checkbox, and
often learns afterwards that the torque was applied about the global Z axis through the origin.

Loadpath:

- **The axis comes from the part.** A cylindrical target (a bore, a shaft's outer face) gives
  its own axis line. A flat target whose faces are round (a shaft's end face, recognised as
  planar faces bounded by one circle) gives the normal through the circle's centre. Anything
  else needs `axis`, which takes the existing `DirectionSchema` (`{"along": "hole2"}`,
  `{"normal": "face.top"}`, `"+Z"`).
- **The line, not just the direction.** An `{along}` reference to a hole fixes the line (its
  axis); a fixed axis or `{normal}` passes through the target's area centroid. The intent line
  says it: "a 35 N·m torque on the end of the shaft, about the shaft's axis, counter-clockwise
  seen from +Z".
- **Sense in words.** Positive is right-handed about the axis direction; the panel shows the
  ring arrow and the sentence, and `reverse` flips it.

## 3. Contracts

`packages/contracts/src/commands/loads/torque.ts` (file created by 00):

```ts
export const TorqueLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("torque"),
  target: supportOrLoadTarget("Faces the torque twists: a bore, a shaft face or a flat end."),
  value: MomentSchema, // "35 N*m"
  axis: Schema.optionalKey(
    DirectionSchema.annotate({
      description:
        'Axis to twist about. Default: the target\'s own axis (a hole or a round face). {"along": "hole2"}, "+Z", or {"normal": …}.',
    }),
  ),
  reverse: Schema.optionalKey(Schema.Boolean),
  name: OptionalName,
})
export const TORQUE_KIND: KindAvailability = {
  available: true,
  when: "A twisting moment on faces (a shaft end, a bore, a hub), about the target's own axis unless axis is given.",
}
```

Errors: `NoAxis` from `load.add`, `item.update` and `study.check` when no axis is given and
the target has none ("The faces of the base have no single axis to twist about." fix: add
`"axis": {"along": "<a hole>"}`). `DirectionNotPlanar` and `DirectionNoAxis` as today for a
reference axis.

`expect` (WA-intent, `contracts/src/intent.ts`): `loads[].kind` gains `"torque"` with `value` a
moment and `direction` the axis; compared as parsed values within 1 % and 2°.

MCP: nothing new; `load.add` reaches agents through `study_apply`, and the kind's `when` through
`commands_describe`.

## 4. Study file changes

Additive; no migration (00 §4). The resolved axis is not stored: like a load direction it is
worked out from the stored reference on every use, so it follows a re-imported part.

## 5. Mesher

None.

## 6. Solver deck

The adapter already distributes a moment like a distributing coupling (`loads.ts`, the `remote`
load with `moment`): forces ∝ wᵢ (wᵢ = ∫ Nᵢ dA) and to the distance from the axis, perpendicular
to it. The torque part maps to that path with zero force and `moment = T·â` about a point on the
axis, so no new numerics. On a circular end face this is the Saint-Venant shear distribution
τ = T r / J; on a bore it is a uniform tangential traction. Written as `*CLOAD`:

```
** load-4: torque 35 N·m about the axis of hole1 (consistent nodal forces)
*CLOAD
1207, 1, -2.13451000000e+01
1207, 2, 4.86200000000e+00
…
```

ccx keyword: `*CLOAD` only (manual, `*CLOAD`). Rejected alternative: `*DISTRIBUTING COUPLING`
with a moment on its reference node. It is equivalent in theory, but it puts the load on a node
Loadpath does not own, and the equilibrium bookkeeping (consistent nodal forces) is already exact
with `*CLOAD`.

## 7. Results, verdict and trust impact

Equilibrium: force residual uses Σ|F| (already safe for a self-balanced load set, ARCHITECTURE
"Equilibrium"); the moment residual carries the check. `SuspiciousMagnitude` gains a torque rule:
the nominal shear T·r/J of the target's equivalent circle above 100× yield is a unit slip
("35 kN·m on a 20 mm shaft").

## 8. UI

LoadPanel field set (`lib/kinds/loads/torque.tsx`): Faces, Torque (quantity field, "N·m"),
Axis (Auto · Along a hole or edge · Normal to faces · Axis), and a Reverse toggle. With Axis on
Auto the panel says, in one line under the field, which axis it found ("the axis of the shaft").
Glyph: a magenta ring of three arrowheads around the axis at the target's mean radius, in
`viewport/src/glyphs/torque.ts`, same in the headless renderer.

## 9. Verification

- **`shaft-torque`** (new case): the `torsion-shaft` geometry with `load.add kind:"torque"` on the
  end face, 100 N·m. Surface twist at mid-length uθ = T z R/(G J) = 0.03941 mm (±2 %), τmax =
  2T/(πR³) = 63.66 MPa (±5 %), root reaction moment 100 N·m (±0.5 %). Timoshenko and Gere,
  _Mechanics of Materials_, §3.3.
- **`hollow-shaft-bore-torque`** (new): a tube with the torque on its bore, the outer end fixed;
  same closed form with J = π(R⁴ − r⁴)/2.
- Equilibrium ≤ 0.1 % on both.

## 10. Tests

- `packages/study/test/kinds/torque.test.ts`: auto axis for a hole, a boss, a round end face;
  `NoAxis` for the base top; a re-import that tilts the shaft turns the axis.
- `apps/server/test/torque.test.ts`: the two cases solve; the reaction moment equals T.
- `apps/web/test/agent-parity.test.ts` row for the torque panel.
- Gallery: torque panel (auto axis found, needs axis), glyph.

## 11. Files touched and owned

`contracts/src/commands/loads/torque.ts`, `study/src/kinds/loads/torque.ts`,
`solver-calculix/src/parts/loads/torque.ts`, `server/src/pipeline/request/loads/torque.ts`,
`web/src/lib/kinds/loads/torque.tsx`, `viewport/src/glyphs/torque.ts`,
`web/src/gallery/areas/kinds/torque.tsx`, `mcp/src/skill/sections/kinds/torque.md`,
`benchmarks/cases/shaft-torque/`, `benchmarks/cases/hollow-shaft-bore-torque/`, and one formula
each in `benchmarks/src/formulas/torque.ts` (00 splits `formulas.ts` the same way, if not, this
lane adds its own file and imports it).

## 12. Dependencies and effort

After 00 and 01. **S**.

## 13. Open questions

None.
