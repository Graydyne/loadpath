# 02 Frequency: natural frequencies and mode shapes (ST-2, PRD H3)

Fills the wave 0 `modal` stub (title "Frequency"). Masses as loads (LD-9 remote mass, LD-10
distributed mass) are not in this spec: they are load kinds, owned by
`docs/specs/loads-elements-results/`; this spec reads them through one interface (section 6).
Prestressed frequencies and "frequency and static from one run" are in 10-companion-results.

## 1. Goal and user story

- **Maya** has a motor bracket and a 1,500 rpm motor. She switches the study to Frequency, sets
  "Excitation 1500 rpm", runs, and reads: "Holds: the first mode, 38.2 Hz, is 1.53× the 25 Hz
  excitation, outside the band from 17.7 to 35.4 Hz. Mode 1 is the tab at the front bending
  along Z." The plot animates mode 1. Quality: trusted; 6 modes carry 94 % of the mass along Z;
  the first frequency moved 0.6 % on a finer mesh.
- **Agent:** `study_apply` with `{"cmd": "study.set", "analysis": {"type": "modal", "modes": 8},
"excitation": {"frequency": "1500 rpm"}}`, then `study_run`, then reads the verdict, the
  modes table and `results_render {"field": "modeShape", "mode": 1}`. A CI script asserts
  `--assert "f1>=40"` and a sweep has an `f1` column.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                | Loadpath instead...                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read a list of frequencies and decide alone whether any is a problem.                                        | Judges the modes against what the user said shakes the part: a minimum frequency, bands to avoid, or an excitation with a separation margin, and names the nearest mode and its ratio.                                                                                                                                              |
| Guess a margin.                                                                                              | Defaults the excitation margin to √2: above a frequency ratio of √2 a base-excited, undamped oscillator transmits less than it receives (Rao, _Mechanical Vibrations_, transmissibility), and says where the number comes from. The user can set another.                                                                           |
| See six modes near 0 Hz on an unheld part and wonder whether the run broke, or read one of them as "mode 1". | Predicts the rigid motions from the supports before solving (the same kinematics as `UnderConstrained`), skips exactly those, and says so in words: "Free to slide along X and turn about Z, so the first 2 modes are the part moving as a whole, skipped." A mismatch between prediction and solve is a trust check (a mechanism). |
| Not know whether enough modes were found.                                                                    | Reads the effective modal mass CalculiX prints and says how much of the mass the modes found carry in each held direction (the 90 % rule of seismic practice, ASCE/SEI 7-22 §12.9.1.1; EN 1998-1 §4.3.3.3.1), and what to do if it is short.                                                                                        |
| Run the mesh convergence by hand, if at all.                                                                 | Re-solves once on a mesh refined where mode 1 stores its strain energy and reports the change. Consistent-mass finite element frequencies are upper bounds that fall under refinement (Strang and Fix, _An Analysis of the Finite Element Method_, 1973, ch. 6), so a rise is itself a warning.                                     |
| Look at a mode-shape colour plot with a meaningless "displacement" legend.                                   | Says the legend is relative ("Mode 1, 38.2 Hz, relative motion"), animates it as an oscillation, and describes each mode in words: what moves, which way, and whether two modes are a pair (a square section bends equally both ways).                                                                                              |

What CalculiX cannot do here, and what stands in: it has no damping in `*FREQUENCY`, so
Loadpath never quotes a resonance amplitude; that needs `*STEADY STATE DYNAMICS` (ST-14, PARITY
wave 9). It has no "skip the rigid modes" option; Loadpath asks for `modes + rigid` modes and
drops the rigid ones itself.

## 3. Contracts

Settings stay as wave 0 declared them (`modes` 1..50, default 6; `range`). The criteria gain
`excitation` (declared in 00, final shape here):

```ts
// packages/contracts/src/analysis/modal.ts (new; analysis.ts imports it)
export const ExcitationSchema = Schema.Struct({
  /** "1500 rpm", "50 Hz": what drives the part. rpm is read as revolutions per minute. */
  frequency: FrequencySchema,
  /** Modes must stay outside [f / margin, f · margin]. Default √2 (1.414). */
  margin: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(1))),
  /** Multiples of the frequency that also excite (e.g. [1, 2] for a two-blade fan). Default [1]. */
  orders: Schema.optionalKey(
    Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
  ),
}).annotate({
  identifier: "Excitation",
  description:
    'What shakes the part, e.g. {"frequency": "1500 rpm"}; modes are kept √2× away unless margin says otherwise.',
})
```

Commands (no new command names):

```jsonc
{ "cmd": "study.set", "analysis": { "type": "modal", "modes": 8 } }
{ "cmd": "study.set", "excitation": { "frequency": "1500 rpm", "orders": [1, 2] } }
{ "cmd": "study.set", "minFrequency": "40 Hz" }
{ "cmd": "study.set", "avoid": [{ "from": "110 Hz", "to": "130 Hz" }] }
{ "cmd": "results.render", "field": "modeShape", "mode": 2 }
{ "cmd": "results.probe", "at": "face.top", "mode": 1 }       // relative motion at the faces
{ "cmd": "view.set", "plot": "modeShape", "mode": 1, "animate": true }
```

`mode` (an `Int` ≥ 1) is a new optional key on `results.render`, `results.probe` and `view.set`,
shared with 03-buckling. It is refused (`InvalidCommand`) on a field that has no modes, and a
mode past the last one found names how many there are.

`ModalSummary` moves into `packages/contracts/src/results/modal.ts` and grows:

```ts
modes: {
  n: number                     // 1 = the lowest elastic mode (rigid modes are not numbered)
  frequency: number             // Hz
  participation: Fraction3      // effective mass fraction along x, y, z
  turning: Fraction3            // effective rotational inertia fraction about x, y, z
  peak: Place                   // where it moves most
  motion: string                // "the tab at the front bending along Z"
  pairedWith: number | null     // a mode within 0.5 % (a repeated root), else null
}[]
massParticipation: Fraction3     // summed over the elastic modes found
rigidModes: { count: number; motions: string }   // "slide along X and turn about Z"
excitation: { mode: number; ratio: number; band: [number, number] } | null  // the nearest mode
convergence: { first: number; refined: number; changePct: number } | null
```

**MCP.** No new tool. `mode` adds about 60 characters to `results_render` and to
`results_probe` (`RENDER_WORDS.mode = "Which mode, 1 = lowest."`); paid for by the trims in the
README's "Tool budget". The skill reference (a section file `packages/mcp/src/skill/sections/frequency.md` after the
loads folder splits `loadpath-fea.md`; not counted in the budget) gets one paragraph: when to use Frequency, what the verdict means, that
mode shapes have no size.

## 4. ANALYSIS_KIND entry and study file

```ts
modal: {
  title: ANALYSIS_TITLE.modal,
  available: true,
  items: { support: "used", load: "ignored", refine: "used", thermal: "ignored" },
  outcomes: ["holds", "fails", "unchecked", "refused"],
  checks: ["mesh", "solver", "modesFound", "rigidModes", "massParticipation", "modeShape", "convergence"],
  defaults: { type: "modal", modes: 6, range: null, criteria: noCriteria("modal") },
},
```

`load: "ignored"` stays here; 10-companion-results turns it to `used`. Study file: v4 (00); a
saved modal study written before `excitation` existed decodes it as null
(`withDecodingDefaultKey`).

Pre-solve problems: `NoMaterial`, and a missing density is `NoMaterial`'s sibling from
`MATERIAL_NEEDS` (01). `NoSupports` is **not** an error: a free part is a valid free-free study;
`study.check` adds a warning-free intent line instead: "Free in all directions: the first 6 modes
will be the part moving as a whole and are skipped."

## 5. Mesher needs

The static mesh, unchanged. The convergence re-solve uses the existing refinement path
(`mesh.refine` faces at half size, the same node budget as the singularity re-solve), aimed at the
faces next to the elements holding the top 20 % of mode 1's strain energy density.

## 6. Solver deck

`packages/solver-calculix/src/steps/frequency.ts` (new) fills `STEPS.frequency`. The model part
is `deck.ts` as for static. Example (written by the step, nodes abbreviated):

```
*HEADING
Loadpath frequency
*NODE
...
*ELEMENT, TYPE=C3D10, ELSET=EALL
...
*MATERIAL, NAME=M1
*ELASTIC
210000., 0.3
*DENSITY
7.85E-09
*SOLID SECTION, ELSET=EALL, MATERIAL=M1
*BOUNDARY
SUP1, 1, 3
*STEP
*FREQUENCY, SOLVER=PASTIX
8, 0., 0.
*NODE FILE
U
*EL FILE
S, NOE
*END STEP
```

- **Mode count.** The step asks for `modes + rigid` modes, `rigid` from the support kinematics
  (`packages/study/src/kinematics.ts`), so a free-free study still gets `modes` elastic modes.
  `range` writes the lower and upper bounds on the data line (manual §7.63: cycles per time; with
  s as the time unit, Hz). An upper bound of 0 is not written: ccx reads it as a bound.
- **Free parts work.** ccx shifts the eigenproblem by σ = 1 (ω² = 1, `arpack.c`), so a singular
  stiffness from an unheld part factors; its rigid modes come out near 0 Hz.
- **Supports** reuse `constraints.ts` unchanged: the manual (§7.63) sets every single-point
  constraint to zero at the start of a frequency step, which is what a support means here.
- **Masses** (interface with the loads specs): `FrequencyRequest` gains
  `masses: readonly { nodes: readonly number[]; weights: readonly number[]; mass: number }[]`, written
  as MASS elements on the nodes (`*ELEMENT, TYPE=MASS`, `*MASS`). Empty until LD-9/LD-10 land.
- **Readers** (`readers.ts`, new blocks): the `.dat` "E I G E N V A L U E O U T P U T" table
  (mode, eigenvalue, rad/time, cycles/time), "P A R T I C I P A T I O N F A C T O R S",
  "E F F E C T I V E M O D A L M A S S" and "T O T A L E F F E C T I V E M A S S"
  (`effectivemodalmass.f`, `writepf.f`); the `.frd` per-mode `DISP` blocks, each block's header
  value cross-checked with the `.dat` frequency (a mismatch, or a NaN, is `ResultsUnreadable`).
  Mass fractions are effective modal mass over total effective mass (manual §6.9.2, eqs. 522–524).
- **Normalisation.** ccx writes mass-normalised modes (manual §6.9.2); the reader rescales each to
  a largest nodal displacement of 1 and records the factor, so a mode shape has no size and the
  legend says "relative".
- **Log.** ccx warns when the highest frequency found is below the range's upper bound
  (`arpack.c`, the `fmax` test): the reader turns that into the `modesFound` warning, not a
  solver warning.

## 7. Results, plots, verdict and trust checks

**Verdict** (`packages/study/src/analysis/modal.ts`, `verdictOf` entry). Criteria are judged on
elastic modes only.

| Outcome   | When                                                                                   | Headline                                                                                                                |
| --------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| holds     | every criterion set is met                                                             | "Holds: the first mode, 38.2 Hz, is 1.53× the 25 Hz excitation, outside the band from 17.7 to 35.4 Hz."                 |
| fails     | any is not; the worst first (furthest inside a band, or furthest below `minFrequency`) | "Fails: mode 2, 31.0 Hz, is inside the band from 17.7 to 35.4 Hz around the 25 Hz excitation (1.24×, margin 1.41)."     |
| unchecked | no criterion set                                                                       | "The first mode is 38.2 Hz. Set what shakes the part to judge it." with `fix` = `study.set {excitation}` placeholder.   |
| refused   | no trusted modes (solver failed, every mode rigid, mechanism found)                    | "No frequencies: the part has a loose piece that moves freely (mode 1 is the tab at the front turning about its edge)." |

`detail` names mode 1's motion. Notes, each said once: a mode below an excitation is passed on
every start-up ("Mode 1 is below the 25 Hz excitation, so the part passes through it on every
start-up."); a repeated pair; the material's density source.

**Trust checks.**

| Check               | Pass                                                 | Warn                                                                                                                                              | Fail                                                                                                                              |
| ------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `modesFound`        | asked n, found n                                     | fewer in the range: "Found 3 modes up to 2 kHz; there may be more above."                                                                         | none found                                                                                                                        |
| `rigidModes`        | the near-zero modes equal the predicted free motions | –                                                                                                                                                 | more near-zero modes than the supports leave free: a mechanism, named by its mode's motion and place; the run is refused          |
| `massParticipation` | ≥ 90 % in each held direction                        | below 90 %: "The 6 modes found carry 72 % of the mass along Z; ask for more modes if the part is shaken along Z." `fix` raises `modes`            | –                                                                                                                                 |
| `modeShape`         | no mode is confined to poor elements                 | a mode whose moving region is mostly elements with SICN below 0.2: "Mode 3 moves only a few badly shaped elements at the thin lip; refine there." | –                                                                                                                                 |
| `convergence`       | first frequency changed ≤ 2 % on the refined mesh    | 2–5 %, or the frequency rose (an upper bound should fall)                                                                                         | > 5 %: "Not trusted: the first frequency is 38.2 Hz on one mesh and 35.9 Hz on a finer one." `fix` refines around mode 1's region |
| `mesh`, `solver`    | as static                                            | as static                                                                                                                                         | as static                                                                                                                         |

"Near zero" for the rigid count: a mode below 1 % of the first elastic mode and below 1 Hz.

**Plots.** `RESULT_FIELD_PRESENTATION.modeShape`: title "Mode 1, 38.2 Hz", legend heading
"Relative motion", range 0 to 1, no unit, no Max callout (a mode shape has no meaningful
maximum); deformed by default at the automatic scale; animation is `sin(ωt)`, not a ramp
(`plotModel` gets `animation: "oscillate"`). Per-vertex value is the relative magnitude.

**Report** (`report/src/sections/modal.ts`): a modes table (mode, frequency, motion in words,
mass fraction x/y/z, right-aligned numbers), the verdict sentence, the mode 1 and nearest-mode
pictures.

**Text** (`text/src/summary/modal.ts`): verdict line, then one line per mode
("2 31.0 Hz the tab at the front bending along Y z 0.02"), then checks.

**Metric** `f1` (Hz) for `--assert` and sweeps.

## 8. UI

- Study tree: Results folder lists "Mode 1, 38.2 Hz" … one row per mode; the active row drives
  the plot. Rigid modes are not rows; one line under the folder says "2 rigid motions skipped".
- Verdict card: the headline; the mono row "38.2 Hz · 1.53× · 94 % mass"; caveats link.
- Modes table opens from the verdict card ("All 8 modes ▸"): mode, frequency, motion, mass
  fraction; clicking a row plays that mode. No badges; a mode inside a band is the only red text.
- Criteria panel: "Excitation" field (unit-aware, rpm or Hz), margin field defaulting to 1.41
  with its reason on hover ("Above √2× the response is smaller than the input; Rao,
  _Mechanical Vibrations_"), optional orders; "Minimum frequency"; "Bands to avoid".
- Animation control: play/pause and speed; still under reduced motion (shows the extreme pose).

## 9. Verification

Benchmarks (`benchmarks/cases/<id>/case.json`, formulas in `benchmarks/src/formulas.ts`):

| Case                                  | Model                                                                                                     | Reference                                                                                               | Tolerance |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------- |
| `cantilever-natural-frequency` (flip) | `examples/cantilever.step`, steel, root fixed                                                             | f1 = (1.8751²/2π)√(EI/ρAL⁴), Blevins, _Formulas for Natural Frequency and Mode Shape_ (1979), Table 8-1 | 2 %       |
| `fixed-fixed-beam`                    | 200 × 10 × 10 mm bar, both ends fixed                                                                     | (4.7300²/2π)√(EI/ρAL⁴), Blevins Table 8-1                                                               | 2 %       |
| `free-free-beam`                      | 200 × 10 × 10 mm bar, no supports                                                                         | 6 rigid modes skipped (`rigidModes` = 6), first elastic (4.7300²/2π)√(EI/ρAL⁴), Blevins Table 8-1       | 2 %       |
| `bar-axial-mode`                      | 400 × 10 × 10 mm bar, root fixed, 20 modes                                                                | first mode with axial participation > 0.5: f = (1/4L)√(E/ρ) (Rao, longitudinal vibration of a bar)      | 2 %       |
| `nafems-fv52` (if licensing allows)   | Simply supported "solid" square plate, NAFEMS _Selected Benchmarks for Natural Frequency Analysis_ (1987) | Published modes                                                                                         | 2 %       |

The beams are slender (L/h ≥ 20) so Euler–Bernoulli is within the tolerance. The cantilever's
first two modes are a pair (square section): the case also checks `pairedWith`. New benchmark
field kind: `{"metric": "f1"}` and `{"metric": "fAxial"}` (00 adds the kind; this spec adds the
second metric's reader).

## 10. Tests at module boundaries

- `packages/solver-calculix/test/frequency.test.ts`: a recorded `.dat`/`.frd` pair reads into the
  modes; a mismatched header is `ResultsUnreadable`; a deck for a free part asks for `modes + 6`.
- `apps/server/test/modal.test.ts` (real ccx): free-free beam skips 6 rigid modes; a part held by
  one sliding face skips 3 and names them ("slide along X, slide along Y, turn about Z"); a part
  with a tab attached by a sliver warns or refuses as a mechanism; asking for 50 modes in a 0–2 kHz
  range where there are 3 warns `modesFound`.
- Verdict: each row of the table above from a canned summary (`packages/study/test/modal-verdict.test.ts`).
- `results.render {field: "modeShape", mode: 9}` with 8 modes fails `InvalidCommand` naming 8.
- Agent parity: the modes table rows and the play button map to `view.set {plot, mode, animate}`
  (`apps/web/test/agent-parity.test.ts`).
- CLI: `loadpath run --assert "f1>=40"` exits non-zero below 40 Hz.
- Guard: no `case "modal"` outside the table files (`test/no-kind-switch.test.ts`, unchanged).

## 11. Files touched and owned

Owns: `packages/contracts/src/analysis/modal.ts`, `packages/contracts/src/results/modal.ts`,
`packages/study/src/analysis/modal.ts`, `packages/solver-calculix/src/steps/frequency.ts`, the
frequency blocks in `readers.ts` (a new `readers/frequency.ts` imported by `readers.ts`),
`apps/server/src/pipeline/kinds/modal.ts`, `packages/report/src/sections/modal.ts`,
`packages/text/src/summary/modal.ts`, `apps/web/src/components/results/Modal*.tsx`,
`scripts/demo-tour/14-modal.json`, the benchmark cases above.
One line each in: `ANALYSIS_KIND`, `STEPS`, `PIPELINES`, `SUMMARY_SCHEMAS`, `SUMMARY_TEXT`,
`REPORT_SECTIONS`, web `analysis-kinds.ts`, `RESULT_FIELD_PRESENTATION`.
Shared with 03 (land first, 03 reuses): the `mode` key on render, probe and view.set
(`contracts/src/commands/results.ts`, `view.ts`), `plotModel`'s oscillating animation.

## 12. Dependencies and effort

Depends on 00 and 01 (density check). Uses `kinematics.ts` (exists). Tip-mass cases wait for
LD-9 (loads specs). **Effort: M** (L with NAFEMS FV52 and the convergence re-solve).

## 13. Open questions

1. Default excitation margin √2: is that the right default for this audience, or should there be
   no default (the user must say)? Rotating-machinery practice uses smaller, amplification-based
   separation margins (API 684); electronics often uses an "octave rule" (2×, Steinberg).
2. Should Frequency move to a Must (PRD open question)? This spec is sized as High-want.
3. Is the convergence re-solve on by default (doubles solve time) or only when a criterion is set?
