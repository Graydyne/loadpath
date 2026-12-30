# 09 Stress-life fatigue (ST-7)

A new type, `fatigue` ("Fatigue", stub in 00): how many cycles of the study's load the part
survives, from the linear static stress and the material's S-N curve. High-cycle, stress-based
(no strain-life, no crack growth), and honest about what it leaves out.

## 1. Goal and user story

- **Maya**'s aluminium pedal crank arm sees its 900 N load on every pedal stroke, from zero to
  full. She sets Fatigue, "From zero to the load", target 10 million cycles, surface "Machined":
  "Fails: lasts about 2.1 million cycles at the inside of the crank's bend, against a target of 10
  million. To reach it, cut the peak stress there by 14 %." Notes: "6061-T6 S-N curve from
  MIL-HDBK-5J Figure 3.6.2.2.8, mean stress taken into account by that curve's own fit; machined
  surface factor 0.83 (Shigley); no reliability factor (50 % survival, the curve's)."
- **Agent:** `study.set {"analysis": {"type": "fatigue", "cycle": {"kind": "zeroBased"},
"surface": "machined"}, "minLife": "1e7"}`, runs, reads `life`, `stressFactorToTarget`, and
  sweeps the bend radius with `--assert "life>=1e7"`.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                                             | Loadpath instead...                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pick a mean-stress theory (Goodman, Gerber, Soderberg, none) from a menu, often applying it to a curve that already includes mean stress. | Reads what the curve is. A curve fitted with mean stress (MIL-HDBK-5J equivalent-stress fits) is used with its own model and no extra correction; a fully reversed curve gets Goodman by default (conservative for most metals; Gerber on request). The note says which and why. Applying both is impossible by construction (`CurveUse` type, section 3). |
| Type a surface factor and a size factor into fields with no source.                                                                       | Offers the surface in words (polished, ground, machined, hot-rolled, as-forged) and computes the Marin factor from the material's ultimate strength by the published formula, naming it.                                                                                                                                                                   |
| Read "life 2.1e6" at a sharp inside corner whose stress grows with every mesh refinement.                                                 | Refuses to give a life at a singular hot spot (RESULTS-METHOD exclusion), as static refuses a stress there, and asks for the real fillet radius.                                                                                                                                                                                                           |
| Get "infinite life" past the last S-N point.                                                                                              | Never extrapolates: above the curve's last cycle count it says "beyond the data, more than 10⁸ cycles" and judges a target beyond the data as unchecked, unless the material's curve documents an endurance limit.                                                                                                                                         |
| Read a life to three significant figures.                                                                                                 | Rounds life to two figures and says "about"; reports a stress factor to the target (how much the peak stress must drop), which is the number design changes act on and is far less uncertain than life (life goes with stress to the power b, b ≈ 4–10).                                                                                                   |

What CalculiX cannot do: fatigue is post-processing; ccx is only the static solve. Loadpath
computes life from the stress field itself (`packages/study/src/fatigue/`), so nothing is missing
from ccx, but this is not a stand-in for testing: the summary says so once.

## 3. Contracts

```ts
// packages/contracts/src/analysis/fatigue.ts
export const CycleSchema = Schema.Union([
  // 00 declared it; final form here
  Schema.Struct({ kind: Schema.Literal("reversed") }), // load swings from +F to −F
  Schema.Struct({ kind: Schema.Literal("zeroBased") }), // 0 to +F
  Schema.Struct({
    kind: Schema.Literal("ratio"), // Fmin/Fmax
    ratio: Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 0.95 })),
  }),
])
export const SURFACES = ["polished", "ground", "machined", "hotRolled", "asForged"] as const
ANALYSIS_SCHEMAS.fatigue = Schema.Struct({
  type: Schema.Literal("fatigue"),
  cycle: CycleSchema, // default { kind: "reversed" }
  surface: Schema.Literals(SURFACES).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("machined")),
  ),
  /** Survival probability; 0.5 is the curve's own (no factor). */
  reliability: Schema.Literals([0.5, 0.9, 0.99, 0.999]).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(0.5)),
  ),
  /** For a fully reversed curve only; ignored (with a note) for curves that carry mean stress. */
  meanStress: Schema.Literals(["auto", "goodman", "gerber", "none"]).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("auto")),
  ),
  criteria: criteria(["minLife"]),
})
```

Inside the study package, the decoded curve and setting become one value so a correction cannot be
applied twice:

```ts
/** How a material's curve is used: either it carries mean stress, or a correction is chosen. */
export type CurveUse =
  | { readonly kind: "ownMeanStress"; readonly curve: EquivalentStressCurve }
  | {
      readonly kind: "corrected"
      readonly curve: FullyReversedCurve | PointsCurve
      readonly correction: "goodman" | "gerber" | "none"
      readonly ultimate: Megapascals
    }
```

`FatigueSummary` (`results/fatigue.ts`):

```ts
life: { cycles: number | null; beyondData: boolean; at: Place }        // null with beyondData = above the curve
stressFactorToTarget: number | null           // peak stress × this = the stress for exactly minLife
governing: { amplitude: number; mean: number; equivalent: number }  // MPa at the governing point
factors: { surface: number; reliability: number; size: number }     // the Marin factors applied
curve: { material: string; source: string; use: "ownMeanStress" | "goodman" | "gerber" | "none" }
notch: { kt: number; q: number; kf: number; radius: number } | null
static: StaticResults                         // the solve it came from (one load case)
```

`life` and `lifeFactor` render fields (00): `life` as log10 cycles per node; `lifeFactor` as the
stress factor to target per node. MCP: render enum +2 (00 budget). Commands use existing names.

## 4. ANALYSIS_KIND entry and study file

```ts
fatigue: {
  title: ANALYSIS_TITLE.fatigue,
  available: true,
  items: { support: "required", load: "required", refine: "used", thermal: "ignored" },
  outcomes: ["holds", "fails", "unchecked", "refused"],
  checks: [...STRESS_CHECKS, "notch"],
  defaults: { type: "fatigue", cycle: { kind: "reversed" }, surface: "machined", reliability: 0.5,
              meanStress: "auto", criteria: noCriteria("fatigue") },
},
```

Pre-solve: `NoFatigueData` (01) when the material has no curve, with fixes: pick a library
material with a curve (named list) or enter S-N points. `NoUltimate` folds into it when a
correction or Marin factor needs the ultimate strength. Study file v4.

The loads of the study define one load state, scaled by the cycle: the load is the peak, and the
cycle says what the valley is. Several load states (a bracket loaded one way then another) need
load cases (LC-1, loads-elements-results specs); with them, the damage from each case's cycles
is summed by the Palmgren–Miner rule (Palmgren, _VDI-Z_ 68 (1924); Miner, _J. Appl. Mech._ 12
(1945) A159–A164). This spec defines `blocks: { case: string; cycles: Cycles }[]` as a reserved
key for that and does not implement it.

## 5. Mesher needs

The static mesh, with the singularity re-solve. Life is sensitive to stress to the power b, so a
stress converged to 3 % can still move life by 30 %; the convergence check's threshold is
tightened for fatigue (section 7).

## 6. Solver deck

The static deck, unchanged. The pipeline (`kinds/fatigue.ts`) runs `solve("static")` once (with
the singularity re-solve) and passes the trusted field to `computeFatigue` (pure).

**Computation** (`packages/study/src/fatigue/life.ts`), per node, for proportional loading (one
load state scaled between valley and peak, which is what a single load case cycled is):

1. **Stress at the peak.** The signed von Mises: von Mises with the sign of the principal stress
   of largest magnitude (sign of the hydrostatic stress where that is ambiguous), so a compressive
   peak is recognised as compressive. For proportional loading this is a standard equivalent (see
   Lee et al., _Fatigue Testing and Analysis_, 2005, ch. 6; to be checked against the book).
2. **Amplitude and mean** from the cycle: reversed σa = |σ|, σm = 0; zero-based σa = σm = σ/2;
   ratio R: σmax = σ, σmin = Rσ.
3. **Equivalent stress for the curve.**
   - `ownMeanStress`: the MIL-HDBK-5J equivalent stress `Seq = Smax (1 − R)^m` (the curve's own
     Walker-type form, already in `material-fatigue.ts`), then `log10 N = a − b log10(Seq − c)`.
   - `corrected`: Goodman σar = σa / (1 − σm/Su) (Goodman, _Mechanics Applied to Engineering_,
     1899); Gerber σar = σa / (1 − (σm/Su)²) (Gerber, 1874); a compressive mean is not credited
     (σm < 0 → σar = σa), which is the conservative practice in Budynas and Nisbett, _Shigley's
     Mechanical Engineering Design_, 10th ed., §6-14.
4. **Marin factors** (Marin, _Mechanical Behavior of Engineering Materials_, 1962; formulas as in
   Shigley §6-9): surface ka = a Su^b with the published (a, b) per surface finish; reliability
   ke from the normal-distribution table for an 8 % coefficient of variation (Shigley Table 6-5);
   size kb = 1 (the curve's specimens and the part are both judged by peak stress; open question
   2). The factors divide the stress before entering the curve (equivalently, they lower the
   curve), applied once.
5. **Life** from the curve; above its last cycle count, `beyondData`.
6. **Notch** (optional, section 7): where the governing point is on a recognised fillet or hole
   whose real radius the mesh resolves (two or more elements around the radius), nothing changes:
   the FE stress already includes Kt, and the notch-sensitivity relief is applied via
   q = 1 / (1 + a/r) (Peterson, _Notch Sensitivity_, in Sines and Waisman eds., _Metal Fatigue_,
   1959), Kf = 1 + q(Kt − 1), so the stress used is σ × Kf/Kt. Kt is estimated as the peak over the
   nominal stress of the same section, which is only possible for a recognised feature; otherwise
   no relief is applied and the note says the result is conservative.

`stressFactorToTarget`: solve the curve for the equivalent stress at `minLife`, divide by the
governing equivalent stress (one number, linear in the load, so it is also the load factor to the
target).

## 7. Results, plots, verdict and trust checks

**Verdict.**

| Outcome   | When                                                                      | Headline                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| holds     | life ≥ target, or beyond the data and the data reach the target           | "Holds: lasts about 30 million cycles, above the target of 10 million."                                                                                   |
| fails     | life < target                                                             | "Fails: lasts about 2.1 million cycles at the inside of the crank's bend, against a target of 10 million. Cut the peak stress there by 14 % to reach it." |
| unchecked | no target, or target beyond the curve's data                              | "Lasts more than 10 million cycles, the end of the material's test data; Loadpath cannot judge 100 million."                                              |
| unchecked | life ≥ target, but the largest block moves the part over 10 % of its size | "No verdict: the part moves 12 % of its size, further than a linear analysis can follow."                                                                 |
| refused   | governing point singular, static not trusted, no curve                    | "No fatigue life: the peak is at a sharp inside corner whose stress has no limit in this model. Give the corner its real fillet radius."                  |

Also always: when the peak stress exceeds yield, the verdict fails with "It yields on the first
cycle, so stress-life does not apply" (low-cycle fatigue is out of scope).

**Trust checks.** The six static checks (on the static solve), with fatigue-specific thresholds
for `convergence`: stress change ≤ 1 % pass, ≤ 3 % warn (life moves with the b-th power), plus:

| Check   | Rule                                                                                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notch` | Pass when the governing point is on a resolved fillet or hole (or on a plain surface). Warn when it is on a fillet resolved by fewer than two elements around the radius ("Refine the bend: life depends on its stress"). |

Notes (each once): the curve and its source; how mean stress was handled; Marin factors; "50 %
survival, as the curve" unless reliability is set; "Fatigue life is an estimate; test before
relying on it for safety."

**Plots.** `life` (legend "Life (cycles)", log scale, labels 10⁴ … 10⁸, reversed rainbow so short
life is red, nodes beyond the data in grey, "beyond data" in the legend); `lifeFactor` (legend
"Stress factor to reach 10 million cycles", red below 1). Hatching of singular regions as static.

**Metrics** `life` (cycles, assert in log space: `--assert "life>=1e7"`), `lifeFactor`.

## 8. UI

- Study settings: "Load cycle" segmented (Reverses · From zero · Ratio…), "Surface" select,
  "Survival" select (50 % · 90 % · 99 % · 99.9 %), "Mean stress" select shown only when the curve is
  fully reversed.
- Criteria: "Target life" field accepting "10 million", "1e7".
- Verdict card: headline, mono row "≈2.1 M cycles · ×0.86 to target · Kf 1.6", caveats.
- Material panel shows the S-N chart (01) with the governing point plotted on it.

## 9. Verification

| Case                      | Model                                                                                 | Reference                                                                                                                                                                                                           | Tolerance                                               |
| ------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `fatigue-smooth-bar`      | Round bar in axial tension, fully reversed, Ti-6Al-4V (fully reversed curve)          | N from the library's fully reversed fit log10 N = a − b log10(Sa − c) at Sa = F/A (MIL-HDBK-5J form; the power law is Basquin's, _Proc. ASTM_ 10 (1910) 625–630)                                                    | life within (1.05)^b, i.e. stress within the static 5 % |
| `fatigue-mean-stress`     | Same bar, 6061-T6, R = 0                                                              | MIL-HDBK-5J equivalent-stress equation evaluated at F/A, R = 0                                                                                                                                                      | same                                                    |
| `fatigue-goodman`         | Bar, fully reversed curve with R = 0.5 loading                                        | Goodman-corrected amplitude (Shigley §6-14), then the same fit                                                                                                                                                      | same                                                    |
| `fatigue-plate-hole`      | Plate with a central hole (the existing `plate-hole-kt` geometry), 4130 steel, R = −1 | Peak σ = Kt σnom with Kt from the Kirsch solution (3.0 for a wide plate) (Pilkey and Pilkey, _Peterson's Stress Concentration Factors_, 3rd ed., chart 4.1), q from Peterson's a for the steel's Su, then the curve | same                                                    |
| `fatigue-singular-corner` | L-bracket with a sharp inside corner                                                  | Refused verdict                                                                                                                                                                                                     | exact                                                   |

The life tolerance `(1.05)^b` is 00's rule: a 5 % stress tolerance carried through the curve's
exponent, so the case is checked on the stress that enters the curve, not a tighter life number.

## 10. Tests at module boundaries

- `packages/study/test/fatigue-life.test.ts`: `CurveUse` built from each library curve kind;
  an `ownMeanStress` curve with `meanStress: "goodman"` set gives the note "ignored" and the same
  life as `auto` (the double-correction guard); Marin factors against Shigley's worked formula
  values; signed von Mises sign; `beyondData` never extrapolated.
- `apps/server/test/fatigue.test.ts` (real ccx): smooth bar and plate-hole within tolerance; a
  singular corner is refused; a peak above yield fails with the low-cycle sentence.
- Verdict table test; CLI `--assert "life>=1e7"`.
- Guard: no `switch` on `CurveUse.kind` outside `fatigue/life.ts` (a table entry in
  `no-kind-switch.test.ts` TABLES).

## 11. Files touched and owned

Owns: `contracts/src/analysis/fatigue.ts`, `results/fatigue.ts`, `packages/study/src/fatigue/`
(`life.ts`, `marin.ts`, `notch.ts`), `study/src/analysis/fatigue.ts`,
`apps/server/src/pipeline/kinds/fatigue.ts`, report and text sections, the fatigue settings and
the S-N point overlay in `apps/web`, the cases. One line in each per-type table.

## 12. Dependencies and effort

Depends on 00, 01 (custom curves, ultimate), the static pipeline (exists). Notch relief uses the
feature finder (fillets and holes, `packages/study/src/features.ts` and `recognise.ts`). Load-case blocks wait for LC-1.
**Effort: L.**

## 13. Open questions

1. Should fatigue ship before load cases? With one load state it covers "this load, on and off",
   which is the common case; varying loads need LC-1.
2. Size factor: Shigley's kb for rotating round sections does not transfer cleanly to a 3D peak
   stress. Keep kb = 1 with a note, or add a stressed-volume method (FKM guideline 2020, highly
   stressed volume) later?
3. Welded parts need detail-category S-N curves (Eurocode 3 part 1-9, IIW); out of scope, or a
   refusal ("welds are not assessed") when the geometry looks welded?
4. Default reliability 50 % (the curve's) or 90 %? 50 % reads as unconservative to most people.

## 14. As built (2026-12-10)

Where the build departs from the sections above (DECISIONS.md wins where they disagree):

- **Settings.** `meanStress` is `goodman` (default), `gerber` or `soderberg`; there is no
  `auto` or `none`. A handbook fit with its own mean-stress model ignores the setting and says
  so, which is the `CurveUse` guard in another form (`fatigue/curve.ts`). Added: `measure`
  (signed von Mises or the signed principal stress of largest magnitude), `loading` and `size`
  (Marin's load and size factors, for curves from rotating-bending tests), `blocks` (a spectrum),
  and `targetSafetyFactor` as the fatigue safety factor's target. Reliability defaults to 90 %
  (DECISIONS.md).
- **Curves.** Besides the library's MIL-HDBK-5J fits, a custom or company material carries an
  endurance limit (Shigley's S-N line), a Basquin fit over its cycles, or fully reversed points;
  points at other stress ratios are not taken. Each handbook fit records the cycles its data cover
  and the stress ratios tested, read off its MIL-HDBK-5J figure; cycles outside them are capped
  or refused, and a stress ratio outside them is refused before the run. 7075-T7351 no longer
  borrows the 7075-T6 curve: the handbook has no figure for the overaged temper.
- **Spectrum before load cases.** `blocks` is implemented (scales of the one load state, each
  with its own cycle and count), not reserved; load states that change direction still wait for
  LC-1.
- **Not built.** Notch relief (the `notch` check passes and says none was applied), the stress
  factor to target (the verdict gives the cut in peak stress to reach the target safety factor
  instead), the life and life-factor plots (one `damage` plot instead), the S-N chart in the
  material panel, the singular-corner refusal case (a singular corner is excluded, never
  refused: the life is read at the trusted peak), and the plate-with-hole case. Welds are not
  detected; every result says welded joints are not assessed. One material per study.
