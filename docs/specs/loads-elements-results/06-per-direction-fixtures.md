# 06 · Fixtures held in chosen directions (FX-5)

Refines PARITY FX-5 (W4-fixtures). Effort **S**. Lane: fixtures (first in the lane; 07 extends
the same kind with values).

## 1. Goal and user story

- **Maya** models a bracket that sits in a slot: it cannot move sideways (X) or down (−Z) at the
  slot faces, but slides freely along Y. She picks the faces, chooses Hold in some directions,
  sets X held, Y free, Z held.
- **Sam** models a shaft in a bearing that allows rotation and axial float: on the journal face
  he holds **radial** only, "around the journal" (a support people call a bearing fixture or a
  frictionless cylinder).
- **An agent** sends `{"cmd": "support.add", "kind": "components", "target": "hole1",
"frame": {"around": "hole1"}, "radial": "fixed"}`.

## 2. Legacy vs Loadpath route

Legacy: a "fixed geometry / advanced" dialog where the user picks faces, then a reference
coordinate system or an axis, then ticks translation boxes in that system; cylindrical frames
need a separate coordinate system feature first, and nothing says when the choice leaves the part
free to spin.

Loadpath:

- **The frame comes from the part.** `frame` is `"global"` (x, y, z), `{"around": <hole or
cylinder>}` (radial, circumferential, axial: the hole's own axis), or `{"normal": <faces>}`
  (normal, and free in-plane: the existing `sliding` is this case with the normal held).
- **The rigid-body check speaks the frame's words.** Holding only radial on one journal leaves
  axial sliding and spin about the axis free; `study.check` already finds this with the rank-6
  check (`kinematics.ts`) and now says "The shaft can still turn about the journal's axis and
  slide along it." with a fix naming the missing direction.
- **Existing kinds stay.** `fixed`, `sliding` and `pinned` remain the one-word answers; the
  panel offers "Hold some directions…" as the fourth option, so the common cases stay one click.

## 3. Contracts

`contracts/src/commands/supports/components.ts`:

```ts
const Hold = Schema.Literals(["fixed", "free"]) // 07 widens this to also take a DisplacementSchema

const ComponentsFrameSchema = Schema.Union([
  Schema.Literal("global"),
  Schema.Struct({ around: SelectorSchema }), // a hole, a boss or a cylindrical face
  Schema.Struct({ normal: SelectorSchema }), // planar faces
]).annotate({ identifier: "ComponentsFrame" })

export const ComponentsSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("components"),
  target: supportOrLoadTarget("Faces held in some directions."),
  frame: Schema.optionalKey(ComponentsFrameSchema), // default "global"
  x: Schema.optionalKey(Hold),
  y: Schema.optionalKey(Hold),
  z: Schema.optionalKey(Hold),
  radial: Schema.optionalKey(Hold),
  circumferential: Schema.optionalKey(Hold),
  axial: Schema.optionalKey(Hold),
  normal: Schema.optionalKey(Hold),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (c) =>
      frameKeysMatch(c) ||
      'Use x, y, z with the global frame; radial, circumferential, axial with "around"; normal with "normal".',
  ),
  Schema.makeFilter((c) => anyHeld(c) || "Hold at least one direction."),
)
```

`frameKeysMatch` and `anyHeld` live in the same file and are exported for the panel. Errors at
apply and check: `DirectionNoAxis` (an `around` reference with no axis), `DirectionNotPlanar`
(a `normal` reference that is not flat), `ComponentsNothingHeld` (every given component free;
the filter catches the literal case, the code exists so `item.update` can report it).

## 4. Study file changes

Additive.

## 5. Mesher

None.

## 6. Solver deck

Global components: `*BOUNDARY` per held dof (today's writer). Frame components: one homogeneous
`*EQUATION` row per node per held direction, `n·u = 0` with n the node's radial, circumferential
or axial unit vector (radial and circumferential are per node, from the axis line). This is the
`sliding` support's path, generalised; constraints stay homogeneous, so the rank check and the
reaction rows (`NR<n>`) work unchanged. `*TRANSFORM, TYPE=C` was rejected: a transformed node's
`*BOUNDARY` and `*EQUATION` dofs become local (manual, `*TRANSFORM`), which breaks any other
support or load that shares the node (ARCHITECTURE notes the same).

```
** support-2: hole1 held radially (n·u = 0 per node)
*EQUATION
3
812, 1, 0.70710678, 812, 2, 0.70710678, 812, 3, 0.
```

ccx eliminates the first dof of each equation, so the writer orders the terms with the largest
coefficient first, and never names a dof that another equation or `*BOUNDARY` already
eliminates (today's rule in `constraints.ts`).

## 7. Results, verdict and trust impact

Reactions (01) are reported in the item's frame as well as globally ("radial 1.2 kN, axial 0").
Partial holds are not singularity sources by themselves; the support-boundary list for the
singularity check includes these faces only when a held direction is tangential to them.

## 8. UI

FixturePanel: Type (Fixed · Sliding · Pinned · Some directions). "Some directions" shows Frame
(Global · Around a hole · Normal to faces) and one row per component with a two-option
segmented control (Held · Free). Glyph: per held direction, a small cone on the faces' centroid
pointing along it, in the support blue; free directions draw nothing.

## 9. Verification

- **`pinned-plate-radial`**: a plate with a hole under in-plane tension, the hole held radially
  only, the far edge held in X only: equilibrium ≤ 0.1 %, the plate free to translate in Y is
  caught by `study.check` (rank check) until Y is held at one node; with it, results equal the
  `sliding`-support version to 1e-6.
- **`shaft-in-bearings`**: the `torsion-shaft` geometry, one journal radial-only, the other
  radial + axial, a torque at the end (02) plus the rank check reporting "turn about the shaft's
  axis" until the torque's reaction is held: correct refusal, then a correct solve with root
  moment = T.

## 10. Tests

- `contracts/test/commands/components.test.ts`: frame and key mismatch messages.
- `study/test/kinds/components.test.ts`: kinematic rows for each frame; the free-mode message
  names radial, circumferential and axial in words.
- Server: both cases; `run-check-agree.test.ts` gains `ComponentsNothingHeld`.
- Gallery: the panel with each frame; the glyph.

## 11. Files touched and owned

Per-kind files for `components` (00 §3.7); `solver-calculix/src/parts/frames.ts` (per-node radial,
circumferential, axial and normal vectors; 07 and 08 import it).

## 12. Dependencies and effort

After 00. **S**.

## 13. Open questions

None.
