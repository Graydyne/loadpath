# 09 · Elastic support (FX-8)

Refines PARITY FX-8 (W4-fixtures). Effort **S**. Lane: fixtures (independent of 06–08 after 00).

## 1. Goal and user story

- **Sam** models a machine foot standing on a rubber pad. He picks the foot's base, chooses
  Elastic, and types the pad's stiffness as "pressure per mm of compression", or picks
  "from a pad: 5 mm of rubber, E = 8 MPa", and Loadpath works out 1.6 N/mm³.
- **An agent** sends `{"cmd": "support.add", "kind": "elastic", "target": "face.-Z",
"stiffness": "1.6 N/mm^3"}`.

## 2. Legacy vs Loadpath route

Legacy: an "elastic support" or "foundation" fixture asking for normal and shear stiffness per
unit area with unit conventions that vary between products, no help in choosing the number, and
a result that is accepted even when the stiffness was off by 1,000.

Loadpath:

- **Say it in the units people have**: foundation modulus (N/mm³, `pci`), or a pad (thickness
  and modulus: k = E/t, which ignores the pad's Poisson effect, said in the help).
- **One number by default**: normal stiffness. Shear stiffness is optional, default 0 (a pad on a
  frictionless floor); the rigid-body check then says the part can slide and the fix offers a
  shear stiffness or a sliding-stop fixture.
- **Sanity**: `SuspiciousMagnitude` when the support is stiffer than the part itself would be as
  a pad (k·t_part > 10·E_part), which means "this is a fixed support".

## 3. Contracts

`contracts/src/commands/supports/elastic.ts`:

```ts
const FoundationSchema = quantitySchema("foundationModulus", "positive")

export const ElasticSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("elastic"),
  target: supportOrLoadTarget("Faces resting on something springy (a pad, soil, a mount)."),
  stiffness: Schema.Union([
    FoundationSchema, // "1.6 N/mm^3"
    Schema.Struct({ thickness: LengthSchema, modulus: PressureSchema }), // a pad
  ]),
  shear: Schema.optionalKey(FoundationSchema),
  name: OptionalName,
})
```

Errors: `ElasticNoNormal` is not needed for planar faces; curved faces use the per-node normal,
and the code is raised only for a target with zero area (degenerate). The kinematic check counts
the elastic directions as held (a spring holds).

## 4. Study file changes

Additive.

## 5. Mesher

None.

## 6. Solver deck

One axial spring per face node, from the node to a fixed ground node one unit length away along
the outward normal: `SPRINGA` elements (manual, `*SPRING`; reader `springs.f`: a first data line
containing a decimal point is SPRINGA stiffness data, otherwise a dof line for SPRING1).

Node stiffness: kᵢ = k · Aᵢ with Aᵢ the node's share of the face area by **diagonal (HRZ)
lumping**, Aᵢ = A · ∫Nᵢ² dA / Σⱼ∫Nⱼ² dA (Hinton, Rock and Zienkiewicz, _Earthquake Engng Struct.
Dyn._ 4, 1976). Plain row-sum lumping (∫Nᵢ dA) gives zero at the corners of a 6-node triangle
and would leave corner nodes unsupported; HRZ is positive at every node and sums to k·A.

Each distinct stiffness needs its own `*SPRING` card, so a support writes one element set per
node. A 10,000-node face adds 10,000 elements, 10,000 ground nodes and 30,000 lines; deck write
time grows by about 0.05 s (measured rate in `timings.json`: 0.2 s for 300k nodes).

```
*NODE
400001, 10.0, 20.0, -1.0            ** support-4/ground/1207 (1 mm below the node, along the normal)
*ELEMENT, TYPE=SPRINGA, ELSET=support-4_k1207
5300001, 1207, 400001
*SPRING, ELSET=support-4_k1207
4.2133e+01
*BOUNDARY
400001, 1, 3, 0.
```

Shear stiffness, if given, adds two SPRINGA per node along two tangents, each with ground nodes.
Reaction: the springs' forces, read from the ground nodes' `RF`, summed as the item's reaction (01).

## 7. Results, verdict and trust impact

- Equilibrium counts ground-node reactions as the support's reaction.
- Summary: "The pad compresses up to 0.12 mm" (the max normal spring stretch), so a person can
  check it against the pad's thickness. A spring in tension (lift-off) is reported: a linear
  spring pulls, a real pad does not, and the verdict notes "The foot lifts off the pad at the
  back edge; a pad cannot pull, so this result is wrong there" when any spring is in tension
  above 1 % of the peak compression. Compression-only would need contact (assemblies' contact
  spec).

## 8. UI

FixturePanel `elastic`: Faces; Stiffness (a field in N/mm³, or "From a pad" with Thickness and
Modulus, which shows the computed value in the line below); Shear stiffness behind a disclosure.
Glyph: small zig-zag springs under the faces, in the support blue.

## 9. Verification

- **`beam-on-elastic-foundation`**: a long steel bar on a foundation, point load at mid-length:
  max deflection P β / (2 k b) with β = (k b / (4EI))^¼, and max moment P/(4β) (Hetényi,
  _Beams on Elastic Foundation_, 1946; also Timoshenko, _Strength of Materials_ Part II, ch. 1).
  ±3 % for deflection, ±5 % for bending stress away from the load.
- **`block-on-pad`**: a rigid-ish block under uniform pressure p on a pad: uniform settlement
  p/k ±0.5 %.

## 10. Tests

- `solver-calculix/test/parts/elastic.test.ts`: HRZ weights positive and summing to the face area
  for a 6-node triangle; the deck card reads (one-element solve).
- Server: both cases; tension warning on a cantilevered block lifting off.
- Kinematics: elastic normal only leaves in-plane sliding free; the message says so.

## 11. Files touched and owned

Per-kind files for `elastic`; `solver-calculix/src/parts/face-weights.ts` (HRZ lumping; the
consistent ∫Nᵢ weights move here from `loads.ts` in 00, so 02, 04 and 09 share one module).

## 12. Dependencies and effort

After 00. **S**.

## 13. Open questions

1. Compression-only pads: wait for contact (assemblies), or add an iterative "drop springs in
   tension and solve again" loop here (cheap, converges in a few passes for most feet)?
