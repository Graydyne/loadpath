# 10 One run, several answers: prestressed frequency and companion results

A static study's loads change a part's stiffness (a tensioned strap rings higher; a compressed
strut lower), and a person checking a part under load usually wants its frequency and its
buckling factor under that same load too. CalculiX does this in one deck with a perturbation
step (manual §6.9.2 and §6.9.4: `*STEP, PERTURBATION` takes the previous static step's state as
the base). This spec adds that: a frequency study that uses its loads, and a static study that
also reports the first frequency and buckling factor, from one run.

## 1. Goal and user story

- **Maya** runs her tensioned guitar-stand strap as a static study with "Also find: first
  frequency". The verdict stays static's; under it: "Under this load the first mode is 212 Hz
  (188 Hz unloaded)."
- **Agent:** `study.set {"analysis": {"type": "modal", "prestress": true}}` to judge the
  frequency under the study's loads, or `study.set {"also": ["frequency", "buckling"]}` on a static
  study, then reads `companions` in the summary.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                   | Loadpath instead...                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Build three studies (static, frequency with "use stress from study 1", buckling) and keep their setups in step. | One study, one mesh, one ccx run with a static step and perturbation steps; the companions can never disagree on setup.                    |
| Not know the loaded frequency differs from the unloaded one.                                                    | Reports both when prestress changes the first frequency by more than 2 % (the unloaded one costs one more frequency step in the same run). |

## 3. Contracts

```ts
// modal settings gain:
prestress: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
// static settings gain:
also: Schema.Array(Schema.Literals(["frequency", "buckling"])).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed([]))),
```

`StaticSummary` and `ModalSummary` gain `companions: { frequency?: { first: number; unloaded: number | null };
buckling?: { factor: number; design: number | null } } | null`. Companions are informational:
they never change the host study's verdict; a companion's failed trust check shows as a note on
the companion line, not as the study's quality.

## 4. ANALYSIS_KIND entry and study file

`modal.items.load` becomes `"used"` (loads are read only when `prestress` is true; with it false
they are kept and ignored, which "used" allows). `study.copy` from static to modal keeps loads
(update `packages/study/test/copy.test.ts`, which today asserts they are dropped). Static's
`checks` are unchanged; companion checks are reported inside `companions`. Study file v4 keys
with defaults.

## 5. Mesher needs

None.

## 6. Solver deck

`STEPS` stays one entry per step kind; the pipeline's step list grows by settings:
`PIPELINES.static.steps` is `["static"]`, and the pipeline appends `"frequency"` and/or
`"buckle"` as perturbation steps when `also` asks. The step writers take
`perturbation: boolean` and write `*STEP, PERTURBATION` with no loads in the frequency step and
the static loads again in the buckle step (§6.9.4: the buckle step's load is scaled on top of the
perturbed base). Example tail:

```
*STEP
*STATIC
... loads ...
*END STEP
*STEP, PERTURBATION
*FREQUENCY
1
*NODE FILE
U
*END STEP
```

Readers take each step's blocks by step number. A prestressed modal study writes the same deck
with the static step's output switched off except reactions.

## 7. Results, verdict and checks

Host verdict unchanged. Companion lines: "Under this load the first mode is 212 Hz (188 Hz
unloaded)." / "Under this load it buckles at 4.2× (3.7× after knockdown)." Companion checks:
02's `rigidModes` and 03's `modeShape` only; a failure reads "not trusted: …" on the line.

## 8. UI

Static study settings: "Also find" with two checkboxes. Companion lines under the verdict card,
one each, in the card's body text style; mode shapes reachable from the Results folder.

## 9. Verification

| Case                    | Model                                                   | Reference                                                                                                                                                                                       | Tolerance |
| ----------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `tensioned-beam-mode`   | Slender beam, pinned ends (needs FX-5), axial tension T | f₁ = (π/2L²)√(EI/ρA) √(1 + TL²/(π²EI)), exact for pinned ends (Timoshenko, Young and Weaver, _Vibration Problems in Engineering_, 4th ed., 1974, beams with axial force; section to be checked) | 2 %       |
| `compressed-strut-mode` | Same under compression P = Pcr/2                        | Same formula with T = −P: f₁ = f₁⁰ √(1 − P/Pcr)                                                                                                                                                 | 2 %       |

Both need pinned ends, so they wait for FX-5 (per-direction fixtures, loads-elements-results
specs). Until then the deck tests cover the feature.

## 10. Tests

Deck snapshots with `also`; the modal study copy keeps loads; companion lines in text and report;
a failing companion check does not change the host study's quality.

## 11. Files touched and owned

`apps/server/src/pipeline/kinds/static.ts` and `kinds/modal.ts` (step list by settings), the
`perturbation` flag in `steps/frequency.ts` and `steps/buckle.ts` (after 02 and 03), the
`companions` key in both summaries, `study/src/copy.ts` test update.

## 12. Dependencies and effort

After 02 and 03 (edits their step files). **Effort: S** (M if the unloaded comparison is in).

## 13. Open questions

1. Should a static study offer companions at all, or only a prestressed modal study? Companions
   keep one study per part; separate studies keep each verdict simple.
