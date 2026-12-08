# 05 · Remote mass (LD-9)

Refines PARITY LD-9 (listed under W3-modal; see "Overlap" below). Effort **S**. Lane: loads,
after 04.

**Overlap.** `docs/specs/study-types/` (modal) also needs this kind. This spec owns the command,
the deck part and the static behaviour; the modal spec consumes the same `MASS` element in its
`*FREQUENCY` step and owns everything frequency-specific. Whichever lands second only adds rows.

## 1. Goal and user story

- **Maya** leaves a 2.4 kg motor out of the model. She adds a remote mass at the motor's centre of
  gravity, connected to the four bolt holes. Under gravity (and later in a frequency study) the
  bracket carries the motor's weight through those holes.
- **An agent** sends `{"cmd": "load.add", "kind": "mass", "target": "holes.motor[*]",
"point": [0, 40, 60], "value": "2.4 kg"}` and gets back the weight it will add under the
  study's gravity.

## 2. Legacy vs Loadpath route

Legacy: a "remote mass" dialog with mass and a 3×3 inertia tensor, a rigid/deformable switch, and
a gravity load the user must remember to add for the mass to weigh anything; the weight is easy
to double-count when the user also adds a force for it.

Loadpath:

- The mass acts under every body load the study has (gravity, centrifugal): nothing to remember.
  `study.check` warns when a static study has a remote mass and **no** body load ("The 2.4 kg
  motor has no weight in this study: add gravity, or remove it."), and the intent line says the
  weight it adds.
- WA-intent's `expect` treats a mass under gravity as its weight, so "the motor weighs 2.4 kg"
  and a 23.5 N force do not both pass silently: a force and a mass on the same faces raise
  `LoadUnexpected` naming both.
- Rotary inertia: **not offered**. CalculiX 2.24 has `*MASS` for a point mass and no rotary inertia
  keyword (no `*ROTARY INERTIA` in `calinput.f`). For statics it does not matter; for modal it
  does, and the modal spec says so in its verdict notes. Stand-in: users who need it split the
  mass into several remote masses around the centre.

## 3. Contracts

`contracts/src/commands/loads/mass.ts`:

```ts
export const MassLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("mass"),
  target: supportOrLoadTarget("Faces the mass hangs from."),
  point: RemotePointSchema, // from 04
  value: quantitySchema("mass", "positive"), // "2.4 kg"
  behaviour: Schema.optionalKey(Schema.Literals(["rigid", "deformable"])), // default "rigid"
  name: OptionalName,
})
```

Default rigid: a mass is almost always a stiff component bolted on. Problem code: the warning
`MassWithoutBodyLoad`, declared in 00's list.

## 4. Study file changes

Additive.

## 5. Mesher

None.

## 6. Solver deck

Static: the reference node R of the rigid spider (04, `connectors/spider.ts`) carries the weight as
`*CLOAD` m·g (and m ω² r⊥ under centrifugal), computed by the part from the study's body loads.
A `MASS` element is also written on the reference node so the modal spec's frequency step has it:

```
*ELEMENT, TYPE=MASS, ELSET=load-6_mass
5200001, 304541
*MASS, ELSET=load-6_mass
2.4e-3                         ** tonne
```

(manual: `*MASS`; element type `MASS` in `elements.f`). The mass element is kept **out of** the
`EALL` set that `*DLOAD GRAV` and `CENTRIF` act on, so ccx does not add its weight a second time;
a test pins this down because whether ccx applies `GRAV` to `MASS` elements in a static step was
not confirmed from the source alone. Deformable behaviour uses the distributing-coupling path of
04, with the weight as the remote force.

## 7. Results, verdict and trust impact

Equilibrium counts the weight at the point. The reactions sum to the part's weight plus the
masses' (01). Intent: "A 2.4 kg mass at [0, 40, 60] on the motor bolt holes (23.5 N under
gravity)".

## 8. UI

LoadPanel `mass`: Faces, Point, Mass, Behaviour. Glyph: a small solid sphere at the point with
dashed spokes, magenta.

## 9. Verification

- **`cantilever-tip-mass-static`**: cantilever with a remote mass at a point beyond its tip under
  gravity; root force = (m_beam + m)g, root moment = m_beam g L/2 + m g (L + e) (statics);
  tip deflection by superposition (Timoshenko and Gere). ±2 %.
- The modal case `cantilever-tip-mass` (Rayleigh, Blevins) belongs to the modal spec.

## 10. Tests

- Deck test: the mass is not in `EALL`; the static result does not change when the `MASS` card is
  removed (proves no double weight).
- Check test: `MassWithoutBodyLoad` with no gravity; gone when gravity is added.
- Intent test: a 23.5 N force plus a 2.4 kg mass on the same holes against `expect` of one 2.4 kg
  load reports `LoadUnexpected`.

## 11. Files touched and owned

Per-kind files for `mass`; uses `connectors/spider.ts` and `nodes.ts` read-only.

## 12. Dependencies and effort

After 04. **S**.

## 13. Open questions

1. Distributed mass (LD-10, mass per area on faces) is the same machinery minus the point; add it
   here as `kind: "mass"` without `point`, or leave it to the modal spec?
