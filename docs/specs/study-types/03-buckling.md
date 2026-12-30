# 03 Linear buckling (ST-3, PRD H4)

Fills the wave 0 `buckling` stub. A buckling study holds the same supports and loads as a static
study; the loads are the reference load the buckling factors multiply.

## 1. Goal and user story

- **Maya** checks a 2 mm aluminium strut that carries 1.2 kN. She switches to Buckling, sets a
  minimum load factor of 3, and reads: "Fails: buckles at 2.5× the load after a 0.88 knockdown for
  a slender column (AISC 360 E3), against a target of 3. Without the knockdown: 2.8×." The note
  under it: "It first yields at 4.6× the load, so buckling governs." Mode 1 is shown as the strut
  bowing sideways about its thin direction.
- **Agent:** sets `{"analysis": {"type": "buckling"}, "minLoadFactor": 3}`, runs, reads
  `criticalLoads` ("Force-1: 2.5 kN"), and when the factor is short, sweeps the wall thickness
  and asserts `--assert "bf>=3"`.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                      | Loadpath instead...                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read "load factor 2.8" and know that a linear eigenvalue is an upper bound for a real, imperfect part.             | Applies a knockdown from published guidance when it can tell what buckles (section 7), names the guidance, and shows both numbers. When it cannot tell, it applies none and says so.                                                                                                                                              |
| Notice by themselves that the factor is below 1 (it already buckles) or negative (the load would have to reverse). | `buckles` outcome below 1; negative factors are listed separately as "would buckle if the load reversed" and never taken as the first factor.                                                                                                                                                                                     |
| Run a separate static study to see whether the part yields first.                                                  | Takes the reference load's own stress from the same run and compares the first-yield factor with the buckling factor. When they are close, it says the true failure load is below both and gives the Merchant–Rankine estimate 1/λ = 1/λcr + 1/λy (Merchant, _The Structural Engineer_ 32 (1954) 185–190), worded as an estimate. |
| Accept a mode that is a crumple of three elements under a point-like load as "the buckling load".                  | The `modeShape` check finds modes confined near a load or support boundary and says "Mode 1 is a local crumple where the load meets the top face, not buckling of the strut", with a fix that spreads the load. A local mode on a real thin wall (web crippling) is kept and named as local.                                      |
| Scale every load, including the weight and the bolt preload.                                                       | Lets the user hold some loads fixed (a preload, not scaled) and scale the rest, which CalculiX supports through a perturbation step (manual §6.9.4).                                                                                                                                                                              |

What CalculiX cannot do and what stands in: `*BUCKLE` takes only the initial-stress stiffness
(manual §7.5: "only the stress stiffness due to the buckling load is taken into account and not the
large deformation stiffness"), it refuses temperature loading in the buckling step (§6.9.4), and it
has no imperfection-sensitive or post-buckling analysis without `NLGEOM` (a PRD non-goal). So the
knockdown factor is how imperfection enters, thermal buckling is not offered (a temperature can
only be a held preload, see 06), and nothing past the first bifurcation is claimed.

## 3. Contracts

```ts
// packages/contracts/src/analysis/buckling.ts (new)
ANALYSIS_SCHEMAS.buckling = Schema.Struct({
  type: Schema.Literal("buckling"),
  modes: Modes, // default 4
  /** "auto": from published guidance by what buckles; a number 0 < k ≤ 1; "none". */
  knockdown: KnockdownSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("auto"))),
  /** Loads applied but not scaled (a preload, the weight). The rest are scaled. */
  held: Schema.Array(ItemIdSchema).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  criteria: criteria(["minLoadFactor"]),
})
export const KnockdownSchema = Schema.Union([
  Schema.Literals(["auto", "none"]),
  Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1)),
])
```

Commands:

```jsonc
{ "cmd": "study.set", "analysis": { "type": "buckling", "modes": 4 } }
{ "cmd": "study.set", "analysis": { "type": "buckling", "knockdown": 0.5, "held": ["load-3"] } }
{ "cmd": "study.set", "minLoadFactor": 3 }
{ "cmd": "results.render", "field": "bucklingShape", "mode": 1 }
```

`held` naming an item that is not a load, or every load, is `InvalidCommand` ("Hold some loads,
not all: at least one load must be scaled to find a buckling factor.").

`BucklingSummary` moves to `packages/contracts/src/results/buckling.ts` and grows:

```ts
factors: { n: number; factor: number; peak: Place; motion: string; local: boolean }[] // positive, ascending
reversed: { n: number; factor: number }[]          // negative factors, |factor| ascending
knockdown: { value: number; basis: string; source: string } | null // null: "none" or not classifiable
design: number | null                              // factors[0].factor × knockdown.value
criticalLoads: { itemId; name; value: string }[]   // design factor × each scaled load, its own unit
preload: { vonMises: ResultLocation; safetyFactor: number | null } // under the reference load
yieldFactor: number | null                         // = preload.safetyFactor: load factor at first yield
combined: number | null                            // Merchant–Rankine estimate when both exist
convergence: { first: number; refined: number; changePct: number } | null
```

MCP: shares `mode` with 02 (no extra cost). `knockdown` and `held` live in `study.set`'s
`analysis`, which `commands_describe` documents; no tool description grows.

## 4. ANALYSIS_KIND entry and study file

```ts
buckling: {
  title: ANALYSIS_TITLE.buckling,
  available: true,
  items: { support: "required", load: "required", refine: "used", thermal: "ignored" },
  outcomes: ["holds", "fails", "buckles", "unchecked", "refused"],
  checks: ["mesh", "solver", "equilibrium", "modeShape", "convergence"],
  defaults: { type: "buckling", modes: 4, knockdown: "auto", held: [], criteria: noCriteria("buckling") },
},
```

Study file v4: `knockdown` and `held` decode with defaults from a file saved before they existed.
A held item that is later removed drops out of `held` in the same history entry ("Removed
Force-2; it is no longer held in the buckling study"), done in `analysis/buckling.ts`'s
item-removed hook, not by a switch in `apply.ts`.

## 5. Mesher needs

The static mesh. Thin walls already get two quadratic elements through the thickness
(RESULTS-METHOD, thin-wall rule); that is enough for a plate or shell wall's buckling half-wave
in most cases, and the convergence check catches the rest. The convergence re-solve refines the
faces under mode 1's largest motion at half size, within the singularity re-solve's node budget.

## 6. Solver deck

`packages/solver-calculix/src/steps/buckle.ts` fills `STEPS.buckle`. With no held loads, one
step; with held loads, a static step then a perturbation step:

```
** model as static (deck.ts) **
*STEP
*STATIC, SOLVER=PASTIX
*CLOAD
** held loads (e.g. the bolt preload) **
12, 3, -50.
*NODE PRINT, NSET=RSET1, TOTALS=YES
RF
*END STEP
*STEP, PERTURBATION
*BUCKLE, SOLVER=PASTIX
4
*CLOAD
** scaled loads **
101, 3, -125.
*NODE FILE
U
*EL FILE
S, NOE
*END STEP
```

- With no held loads the first step is left out and the `*BUCKLE` step carries every load (§7.5:
  the static solve of the buckling load is done automatically). Gravity in the scaled set is
  `*DLOAD, GRAV` in the buckle step; a held gravity goes in the static step.
- The reference stress for `preload` and `yieldFactor` comes from the buckling step's own `S`
  output (the stress under the scaled load, which ccx computes), so no extra solve is needed.
  With held loads, `preload` is the sum state: the static step's stress plus the scaled load's,
  read from both steps.
- Prescribed displacements are refused in a buckling study (§6.9.4: "the load specified in a
  *BUCKLE step should not contain prescribed displacements") with `CheckFailed` naming the
  support, once FX-6 exists.
- Readers: `.dat` "B U C K L I N G F A C T O R O U T P U T" (`writebv.f`), and the per-mode
  `DISP` blocks of `.frd`, each cross-checked with the `.dat` factor. Mode shapes are normalised
  to a largest displacement of 1, as for frequency.
- The step asks for `modes + 2` factors so that a couple of negative factors do not leave fewer
  positive ones than asked; `modesFound`-style wording is in the summary text.

## 7. Results, plots, verdict and trust checks

**Knockdown, "auto".** Loadpath classifies what mode 1 buckles from the geometry under its
moving region (`packages/study/src/analysis/buckling-class.ts`), and applies:

| What buckles (how it is told)                                                                                                            | Knockdown                                                                                                                                                     | Source                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A thin cylindrical wall under axial compression (the moving faces are one cylinder, R/t > 10 from the wall finder, motion radial)        | γ = 1 − 0.901(1 − e^(−φ)), φ = (1/16)√(R/t)                                                                                                                   | NASA SP-8007, _Buckling of Thin-Walled Circular Cylinders_ (1968), and its update NASA/SP-8007-2020/REV 2 (NESC, 2020) |
| A slender column or strut (the whole part moves as a beam: one bending half-wave along the longest axis, slenderness KL/r > 4.71√(E/Fy)) | 0.877 on the elastic load, the ratio between AISC's slender-column strength and the Euler load, which accounts for initial crookedness                        | ANSI/AISC 360-16, Specification for Structural Steel Buildings, §E3, Eq. E3-3                                          |
| A flat plate or wall in compression or shear (moving faces planar, motion normal to them)                                                | 1 (flat plates are not imperfection sensitive at first buckling and have post-buckling reserve), with a note saying so                                        | Timoshenko and Gere, _Theory of Elastic Stability_, 2nd ed. (1961), ch. 9                                              |
| Anything else (a mixed or local mode, a cone, a sphere, a stocky column)                                                                 | none: "No knockdown applied: Loadpath cannot tell what kind of structure buckles here. Real parts buckle below this factor; set a knockdown if you know one." | –                                                                                                                      |

The AISC factor is written for steel members and the NASA formula for isotropic cylinders; the
basis sentence says which, so the user can override. The design factor is what the verdict uses;
the raw factor is always shown beside it.

**Yield first.** `yieldFactor` is the static safety factor under the reference load (yield /
trusted peak von Mises; with held loads, the factor on the scaled part that reaches yield, solved
linearly). Notes:

- `yieldFactor < design`: "It yields at 1.6× the load, before it buckles at 2.4×, so strength
  governs and the buckling factor is optimistic." The verdict is judged on the lower of the two
  only when the user set `minLoadFactor` (the target is a factor on the load, whatever the cause).
- Within a factor of 2 of each other: "Buckling and yielding interact here: expect failure near
  1.0× (Merchant–Rankine estimate)." (`combined`.) For columns this is the Johnson-parabola
  region of Budynas and Nisbett, _Shigley's Mechanical Engineering Design_, 10th ed., §4-13,
  which the note cites when the class is "column".

**Verdict.**

| Outcome   | When                                                                | Headline                                                                                                                                          |
| --------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| holds     | design factor ≥ `minLoadFactor` (and ≥ yield factor rule above)     | "Holds: buckles at 3.2× the load after a 0.88 knockdown for a slender column, above the target of 3."                                             |
| fails     | design factor < target, ≥ 1                                         | "Fails: buckles at 2.1× the load (knockdown 0.75), against a target of 3."                                                                        |
| buckles   | design factor < 1                                                   | "Buckles: at 0.62× the load. Force-1 must stay under 745 N." (always failing, target or not)                                                      |
| unchecked | no target, factor ≥ 1                                               | "Buckles at 2.8× the load." with the target `fix`                                                                                                 |
| unchecked | factor ≥ target, but the loads move the part over 10 % of its size  | "No verdict: the part moves 12 % of its size, further than a linear analysis can follow."                                                         |
| refused   | no positive factor found, or mode 1 is a load-introduction artefact | "No buckling factor: every mode found needs the load reversed." / "Mode 1 is a local crumple where the load meets the top face; spread the load." |

**Trust checks.**

| Check            | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `equilibrium`    | Of the reference load's static solve, as static (0.1 % pass, 1 % warn).                                                                                                                                                                                                                                                                                                                                                                                            |
| `modeShape`      | Localisation: the share of the part's volume whose mode-1 motion exceeds half its maximum. Below 2 % **and** the peak within two element sizes of a loaded or supported face's boundary: **fail** (an artefact of load introduction; fix: spread the load, e.g. a remote rigid load once LD-8 exists). Below 2 % elsewhere: **warn** and name it local ("a local buckle of the thin lip"). Also fails when the moving region is mostly poor elements (SICN < 0.2). |
| `convergence`    | First factor on the refined mesh moves ≤ 3 % pass; 3–10 % warn; > 10 % fail ("Not trusted").                                                                                                                                                                                                                                                                                                                                                                       |
| `mesh`, `solver` | As static. A negative-only result is a `solver` pass with the refused verdict.                                                                                                                                                                                                                                                                                                                                                                                     |

No singularity re-solve: a singular corner's stress does not change the buckling factor much,
but the preload's peak used for `yieldFactor` is the trusted peak, and when the static stress has
an excluded singularity the yield note says the factor is from the trusted peak.

**Plots.** `bucklingShape` as `modeShape` (relative, deformed, oscillating), titled "Mode 1,
factor 2.8". `vonMises` of the reference load stays available as the second field, titled
"Stress under the reference load".

**Report:** factors table (mode, raw factor, design factor, motion, local or not), critical loads
per scaled load, the knockdown basis and source, the yield comparison.

**Metric** `bf` (the design factor).

## 8. UI

- Criteria panel: "Minimum load factor"; "Knockdown": Auto (shows what it found, e.g. "Auto: 0.88
  for a slender column"), None, or a number; a "Held, not scaled" multi-select of loads.
- Tree: Results lists "Mode 1, factor 2.8"; loads that are held carry a small lock glyph and the
  word "held" on hover.
- Verdict card: headline, mono row "2.5× design · 2.8× raw · yields at 4.6×", caveats link.

## 9. Verification

| Case                              | Model                                                                                                                                                                                                                                              | Reference                                                                                                                         | Tolerance |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `euler-buckling` (flip)           | Pinned-pinned column, 10 × 10 × 500 mm. Modelled as its exact equivalent, the fixed-free half column 250 mm long (same Pcr = π²EI/L², Timoshenko and Gere §2.2), until per-direction fixtures (FX-5) allow true pinned ends; the case text says so | Pcr = π²EI/(KL)², K = 1, Timoshenko and Gere §2.1                                                                                 | 2 % (raw) |
| `euler-fixed-free`                | 10 × 10 × 300 mm, base fixed, axial force on the top face                                                                                                                                                                                          | K = 2                                                                                                                             | 2 %       |
| `euler-fixed-fixed`               | 10 × 10 × 500 mm, both ends fixed, the top end loaded through a sliding support (axial motion free) once FX-6 or FX-5 lands                                                                                                                        | K = 0.5                                                                                                                           | 2 %       |
| `plate-buckling-ss`               | Square plate under uniaxial edge compression, simply supported edges (needs FX-5)                                                                                                                                                                  | σcr = kπ²E/(12(1−ν²))(t/b)², k = 4, Timoshenko and Gere §9.2                                                                      | 3 %       |
| `thin-cylinder-axial` (knockdown) | R/t = 100 cylinder in axial compression                                                                                                                                                                                                            | Classical σcr = Et/(R√(3(1−ν²))) (Timoshenko and Gere §11.4) for the raw factor; the design factor equals raw × SP-8007 γ exactly | 3 % raw   |

Benchmark field kind `{"metric": "bf"}` with the raw factor (the reference is elastic);
`{"metric": "bfDesign"}` is checked only for the knockdown case, exactly.

## 10. Tests at module boundaries

- `packages/solver-calculix/test/buckle.test.ts`: decks with and without held loads (the
  `*STEP, PERTURBATION` form); the reader on a recorded `.dat` with a negative factor.
- `packages/study/test/buckling-class.test.ts`: cylinder, column, plate and "unclassified" from
  synthetic geometry and mode shapes; the knockdown and its sentence.
- `apps/server/test/buckling.test.ts` (real ccx): fixed-free column within 2 %; a point-like load
  on a corner patch fails `modeShape`; a stocky column (L/r = 20) gets the yield-first note; a
  tension-only load gives the refused "load reversed" verdict.
- Verdict rows as a table test; `criticalLoads` in each load's own unit (`"2.5 kN"` for a load
  written in kN).
- Agent parity: the knockdown control and held-loads picker map to `study.set {analysis}`.

## 11. Files touched and owned

Owns: `packages/contracts/src/analysis/buckling.ts`, `results/buckling.ts`,
`packages/study/src/analysis/buckling.ts`, `buckling-class.ts`,
`packages/solver-calculix/src/steps/buckle.ts`, `readers/buckle.ts`,
`apps/server/src/pipeline/kinds/buckling.ts`, `packages/report/src/sections/buckling.ts`,
`packages/text/src/summary/buckling.ts`, `apps/web/src/components/results/Buckling*.tsx`,
`scripts/demo-tour/15-buckling.json`, the cases above; one line in each per-type table. Reuses
02's `mode` key and oscillating plot.

## 12. Dependencies and effort

Depends on 00; on 02 for `mode` and the shape plot (or builds them itself if it lands first, and
02 reuses). The pinned and plate cases depend on FX-5/FX-6 (loads-elements-results specs).
**Effort: M.**

## 13. Open questions

1. Is auto-knockdown on by default? It is the honest default, but it changes the headline number
   from what other tools print; the raw factor is always beside it.
2. Should the verdict judge `minLoadFactor` against min(buckling, yield) as written here, or keep
   buckling and strength as separate verdicts?
3. Merchant–Rankine is written for frames; is an "estimate" note acceptable for general solids, or
   should it appear only for the column class?
