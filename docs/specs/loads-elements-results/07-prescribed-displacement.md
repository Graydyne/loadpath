# 07 · Prescribed displacement (FX-6)

Refines PARITY FX-6 (W4-fixtures). Effort **S**. Lane: fixtures, after 06 (same files).

## 1. Goal and user story

- **Priya** checks a clip that must deflect 1.5 mm to snap over a rib. She holds the clip's base,
  picks the hook face, and sets "move −1.5 mm in Z, free in X and Y". The result tells her the
  stress at the root and the force it took.
- **An agent** checks an interference: `{"cmd": "support.add", "kind": "components", "target":
"hole1", "frame": {"around": "hole1"}, "radial": "0.05 mm"}` (a press fit expanding the bore
  by 0.05 mm) and reads the reaction to get the fit pressure times area.

## 2. Legacy vs Loadpath route

Legacy: a separate "enforced displacement" fixture, whose values are entered in a chosen frame;
the force it took is a second query in the reaction tool; nothing says that a displacement-driven
model's stress does not depend on the load you thought you applied.

Loadpath:

- **One kind, a value instead of "fixed".** Each component of 06 takes `"fixed"`, `"free"` or a
  length. A held component is a displacement of 0.
- **The answer includes the force it took.** The reaction (01) is the headline for a
  displacement-driven model ("Moving the hook 1.5 mm takes 18 N"), and the summary says the
  result is driven by a displacement, so the stress does not scale with any load.
- **Size sanity.** A prescribed displacement above 5 % of the part's bounding-box diagonal gets
  `SuspiciousMagnitude` ("1.5 m is larger than the part; did you mean mm?") and, separately, the
  existing large-displacement note applies when the result's max displacement exceeds the small-
  displacement limit (RESULTS-METHOD).

## 3. Contracts

`contracts/src/commands/supports/components.ts` (06's file): widen `Hold`:

```ts
const Hold = Schema.Union([Schema.Literals(["fixed", "free"]), DisplacementSchema]) // "-1.5 mm"
```

and the `anyHeld` filter counts a value as held. The remote support of 04 already uses the same
`Hold`. `expect` gains `supports[].displacement` for a moved support, compared within 1 %.

## 4. Study file changes

Additive. A 06 item stays valid.

## 5. Mesher

None.

## 6. Solver deck

Global components: a valued `*BOUNDARY` **inside the step** (manual, `*BOUNDARY`: "the value of
the displacement"; values in model data apply to every step, the step form is clearer and
lets the study-types specs use it per step):

```
*STEP
*STATIC, SOLVER=PASTIX
*BOUNDARY
NR3, 3, 3, -1.5
```

Frame components (radial, normal …): the equation `n·u = d` is not homogeneous, and ccx's
`*EQUATION` has no right-hand side. Loadpath adds one extra node (from `NodeIds`, 00 §3.8) per
item, fixes its dof 1 at 1.0 in the step, and writes `n·u − d·u_extra = 0`:

```
*NODE
304539, 0., 0., 0.               ** support-3/unit
*EQUATION
4
812, 1, 0.70710678, 812, 2, 0.70710678, 812, 3, 0., 304539, 1, -0.05
*STEP
*STATIC, SOLVER=PASTIX
*BOUNDARY
304539, 1, 1, 1.
304539, 2, 3, 0.
```

The extra node is in no element, so it adds three free dofs; fixing all three keeps the system
non-singular. Its reaction is not a part reaction and is left out of the equilibrium sums (the
row's reaction appears on the real nodes through the equation's multiplier, which ccx reports as
`RF` on the dependent dofs; the 01 reaction for the item sums those).

Equilibrium for displacement-driven models: no applied load, so the force residual uses the sum
of reaction magnitudes as its scale (ARCHITECTURE's Σ|F| rule), and the reactions of the moved
support and the holding support must balance.

## 7. Results, verdict and trust impact

The summary's first line for a model with no loads and a moved support is the moved support's
reaction. `NoLoads` no longer fires when a support has a non-zero value. Singularity: a moved
face's boundary is a support boundary (as fixed).

## 8. UI

06's component rows gain a third option, Move, which opens a quantity field ("mm"). Glyph: the
cone of 06 with a short dashed arrow of the prescribed length (scaled like the deformed shape).

## 9. Verification

- **`cantilever-imposed-tip`**: a square cantilever, tip face moved δ in Z, free in X and Y:
  tip reaction P = 3EIδ/L³ and root stress σ = 3Eδc/L² (Timoshenko and Gere, cantilever); ±2 %
  away from the tip face.
- **`thick-cylinder-press-fit`**: a thick tube, bore moved radially by δ: bore pressure p from
  Lamé, p = Eδ(b² − a²)/(a((1 + ν)b² + (1 − ν)a²)) for a free outer surface (Timoshenko and
  Goodier, §28, thick cylinders, plane stress); hoop stress at the bore ±3 %.

## 10. Tests

- `solver-calculix/test/parts/components.test.ts`: the extra-node equation on a one-element deck
  gives n·u = d to 1e-10.
- Server: both cases; reaction equals the closed-form force.
- Check: `NoLoads` silent with a moved support; `SuspiciousMagnitude` for 1.5 m.

## 11. Files touched and owned

Same per-kind files as 06 (sequential), plus the moved-support line in `packages/text`.

## 12. Dependencies and effort

After 06. **S**.

## 13. Open questions

None.
