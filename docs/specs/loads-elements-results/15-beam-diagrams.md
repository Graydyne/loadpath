# 15 · Beam diagrams (SB-7)

Refines PARITY SB-7 (W5-beams). Effort **S/M**. Lane: elements, after 14.

## 1. Goal and user story

- **Sam** clicks the top rail of his frame and sees its bending-moment and shear diagrams drawn
  on the member in the viewport, with the peak marked ("1.24 kN·m at the left joint").
- **An agent** calls `{"cmd": "results.list", "path": {"along": "member.7"}, "fields": ["N",
"V2", "M3"], "points": 21}` and gets the diagram as rows.

## 2. Legacy vs Loadpath route

Legacy: open a beam-diagram tool, choose members one by one, choose the quantity and the local
axis, then read a 2D chart in a separate window; local axes are labelled 1/2/3 or y/z with
conventions the user must look up.

Loadpath: diagrams appear on the members in the 3D view (the person sees which way the moment
bends the member), and the quantity names are said in words: "axial force", "shear (up)",
"bending about the strong axis". The same data is one `results.list` call with a member path.

## 3. Contracts

`contracts/src/commands/results/list.ts` (00 split): `ListPathSchema` gains `{along: Selector}`
for members (20 adds the same form for edges; one schema, two owners: this spec owns member
paths, 20 owns edge and curve paths; sequence 20 first, README). `LIST_FIELDS` gains `N`, `V2`,
`V3`, `T`, `M2`, `M3` with descriptions in words. `results.render` gains `diagram: "N" | "V2" |
"V3" | "T" | "M2" | "M3"` for beam models; after study-types' T1 (00 §3.6) this is described as
"a field from `results_summary`'s `fields`", so it costs about 40 characters in `results_render`.

## 4. Study file changes

None.

## 5. Mesher

None.

## 6. Solver deck

`*EL FILE, SECTION FORCES` in the step (reader `noelfiles.f`; manual `*EL FILE`). It cannot be
combined with `OUTPUT=3D` (the reader refuses), so a beam model's step writes
`*NODE FILE, OUTPUT=2D` and `*EL FILE, OUTPUT=2D, SECTION FORCES`, and stresses for B32R come
from a second request in the same step without the section-force keyword only if the reader
allows two `*EL FILE` cards (to be confirmed by a deck probe). If it does not, B32R stresses are
computed from section forces (as for U1, 14 §7), which is exact for the beam theory used.

```
*EL FILE, OUTPUT=2D, SECTION FORCES
*NODE FILE, OUTPUT=2D
U
```

## 7. Results, verdict and trust impact

No new check. Diagrams use the same numbers as the verdict. Sign convention stated in the panel
(positive moment = tension on the member's "down" side, with the member's up tick shown).

## 8. UI

Result bar: when the model is beams, Diagram (None · Axial · Shear · Moment · Torque) with a
strong/weak toggle for shear and moment. Diagrams drawn as filled ribbons perpendicular to the
member in its bending plane, scaled so the largest is 15 % of the model size, the peak labelled.
Clicking a member opens its 2D chart in the side panel (plain line chart, values on hover).

## 9. Verification

- **`simply-supported-udl`**: Mmax = wL²/8 at mid-span, V = wL/2 at the ends; ±0.5 %.
- **`propped-cantilever-point`**: M at the fixed end = 3PL/16 for a mid-span load (statically
  indeterminate closed form, Hibbeler); ±0.5 %.
- **`portal-frame`** (14): the base and knee moments on the diagram equal the closed form.

## 10. Tests

- `solver-calculix/test/frd-section-forces.test.ts`: reading section forces from a two-element deck.
- Server: `results.list` with a member path returns 21 rows matching the closed form.
- Gallery: the diagram ribbons and the member chart.

## 11. Files touched and owned

`solver-calculix/src/frd-section-forces.ts`, `viewport/src/diagrams.ts`, the result-bar diagram
control, member path in `results/list.ts` (after 20).

## 12. Dependencies and effort

After 14 and 20. **S/M**.

## 13. Open questions

None.
