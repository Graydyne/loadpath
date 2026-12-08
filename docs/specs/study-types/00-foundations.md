# 00 Foundations: the shared unions, two new type stubs, and the budget

Covers no PARITY row by itself. It is the small commit every other spec in this folder starts
from, so that the lanes in [README.md](README.md) touch disjoint files. It does for this folder
what wave 0 did for PARITY section 4: declare every closed-list member up front, with stub
behaviour, so later agents fill entries instead of editing shared unions at the same time.

## 1. Goal and user story

- **Person (Maya):** nothing visible changes, except that the study type menu lists "Transient
  thermal" and "Fatigue" as "not available in this build yet", the same way Frequency was after
  wave 0.
- **Agent:** `study.set {"analysis": {"type": "fatigue"}}` works and `study.run` refuses with
  `AnalysisNotAvailable` and its fix, exactly as the wave 0 stubs do. `commands_describe` lists
  the new criteria keys.

## 2. Legacy vs Loadpath route

Not user-facing. The point is engineering: a legacy tool bolts each study type on with its own
dialogs and code paths; Loadpath keeps "add one entry per table" true for the two types PARITY did
not declare (transient thermal, fatigue), so the type-level test keeps proving that a type cannot
be half supported.

## 3. Contracts

All in `packages/contracts/src`. Every addition is a closed-list member; behaviour comes later.

```ts
// analysis.ts
export const ANALYSIS_TYPES = [
  "static",
  "modal",
  "buckling",
  "thermal",
  "thermalStress",
  "transientThermal",
  "fatigue",
] as const
ANALYSIS_TITLE.transientThermal = "Transient thermal"
ANALYSIS_TITLE.fatigue = "Fatigue"

// New criterion keys (flat on study.set, like the existing ones):
CRITERION_FIELDS.excitation = Schema.NullOr(ExcitationSchema) // 02-frequency
CRITERION_FIELDS.minLife = Schema.NullOr(CyclesSchema) // 09-fatigue
CRITERION_TEXT.excitation = "excitation frequency"
CRITERION_TEXT.minLife = "minimum life"

// Stub members (settings filled by their specs; criteria final here):
ANALYSIS_SCHEMAS.transientThermal = Schema.Struct({
  type: Schema.Literal("transientThermal"),
  duration: DurationSchema, // "600 s"; default "600 s"
  initialTemperature: TemperatureSchema, // default "20 °C"
  criteria: criteria(["maxTemperature"]),
})
ANALYSIS_SCHEMAS.fatigue = Schema.Struct({
  type: Schema.Literal("fatigue"),
  cycle: CycleSchema, // default {"kind": "reversed"}
  criteria: criteria(["minLife"]),
})
ALL_RESULT_FIELDS += ["life", "lifeFactor"]
ANALYSIS_FIELDS.transientThermal = ["temperature", "heatFlux"]
ANALYSIS_FIELDS.fatigue = ["life", "lifeFactor", "vonMises"]
ANALYSIS_METRICS.transientThermal = ["tmax"]
ANALYSIS_METRICS.fatigue = ["life"]
```

`ExcitationSchema`, `CyclesSchema`, `DurationSchema` and `CycleSchema` are defined in this commit
with their final shapes (spelled out in 02 and 09), so later specs never edit `analysis.ts` beyond
their own member. `DurationSchema` is `quantitySchema("time", "positive")`, which needs one new
dimension, `time` (`s`, `min`, `h`; internal s), in `units.ts`. That is the only `units.ts` edit
in this folder.

Other unions, each with its gallery state:

| Union                            | Added                                                                                                                                                       | Owner that fills it         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `QUALITY_CHECK_IDS` (results.ts) | `modeShape` (buckling/frequency mode is global, not a local artefact), `massParticipation`, `heatBalance` exists, `timeStep` (transient), `notch` (fatigue) | 02, 03, 08, 09              |
| `ITEM_KINDS` (geometry.ts)       | `thermal` (id `thermal-1`)                                                                                                                                  | 04                          |
| Problem codes (`Problem.code`)   | `NoHeatPath`, `NoConductivity`, `NoExpansion`, `NoSpecificHeat`, `NoFatigueData`                                                                            | 04, 05, 06, 08, 09          |
| Error codes (errors.ts)          | none new: refusals reuse `CheckFailed` and `AnalysisNotAvailable`                                                                                           | –                           |
| `RESULT_FIELDS` (render)         | `modeShape`, `bucklingShape`, `temperature`, `heatFlux`, `life`, `lifeFactor`                                                                               | 02, 03, 05, 09              |
| Benchmark field kinds            | `{"metric": "f1" \| "bf" \| "tmax" \| "life"}` beside `displacement` and stress fields, with tolerances (below)                                             | 02 first; others add a line |

Benchmark tolerances (`benchmarks/src/cases.ts` `TOLERANCE`, a case still cannot choose its own):

| Kind        | Tolerance                                                                                                                    | Why                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| frequency   | 2 %                                                                                                                          | PRD tier 1 "beam natural frequencies", same as displacement (frequency goes as √(k/m)) |
| load factor | 2 %                                                                                                                          | An eigenvalue of the stiffness, like displacement                                      |
| temperature | 2 % of the case's temperature span (max − min of the reference), never of the °C value                                       | A percentage of 80 °C is meaningless (°C has an arbitrary zero)                        |
| life        | the life ratio equivalent to 5 % on stress: within a factor (1.05)^b of the reference, b the curve's slope; reported as both | Life is a power of stress (b ≈ 5 to 12): 5 % on stress is 30 % to 80 % on life         |

## 4. ANALYSIS_KIND entries and study file

```ts
transientThermal: {
  title: ANALYSIS_TITLE.transientThermal,
  available: false,
  items: { support: "ignored", load: "ignored", refine: "used", thermal: "required" },
  outcomes: ["holds", "fails", "unchecked", "refused"],
  checks: ["mesh", "solver", "heatBalance", "timeStep"],
  defaults: { type: "transientThermal", duration: SIX_HUNDRED_S, initialTemperature: ROOM_TEMPERATURE,
              criteria: noCriteria("transientThermal") },
},
fatigue: {
  title: ANALYSIS_TITLE.fatigue,
  available: false,
  items: { support: "required", load: "required", refine: "used", thermal: "ignored" },
  outcomes: ["holds", "fails", "unchecked", "refused"],
  checks: ["equilibrium", "mesh", "singularity", "convergence", "rigidBody", "solver", "notch"],
  defaults: { type: "fatigue", cycle: { kind: "reversed" }, criteria: noCriteria("fatigue") },
},
```

Adding `thermal` to `ITEM_KINDS` makes every existing entry need a `thermal` key: `ignored` for
static, modal, buckling and fatigue; `required` for thermal and transient thermal; `used` for
thermal stress (a thermal stress study can also run from a uniform temperature load alone,
06-temperature-load).

**Study file.** A v3 reader cannot decode a `thermal` item and must say "written by a newer
Loadpath" instead of failing on a field, so the format version changes. The assemblies folder
claims v4 (`assemblies/01-bodies-and-materials.md`, material per body), and the loads folder's
idealisation spec joins the same v4. The rule (README, interface I3): if the assemblies v4 has not
shipped in a release when this commit lands, the `thermal` item kind and the new analysis types
join that v4 (`file-v3.ts` and `migrateV3` are theirs; this commit adds decode members); if it
has shipped, this commit bumps to v5 with `file-v4.ts`. Every later spec in this folder adds keys
with `Schema.withDecodingDefaultKey`, so it needs no further bump until a release ships the
version.

`ItemIdSchema`'s pattern (contracts `geometry.ts`) gains `thermal` beside the kinds the other
folders add, in the same commit as `ITEM_KINDS`.

## 5. Mesher needs

None.

## 6. Solver deck

None. `STEP_KINDS` stays `["static", "frequency", "buckle", "heat"]`: transient heat is the
`heat` step with a time period (08), fatigue is post-processing of `static` steps (09).

## 7. Results, verdict and trust checks

Stub summaries in `SUMMARY_SCHEMAS` for the two new types (filled by 08 and 09):

```ts
TransientThermalSummary = { ...summaryCommon("transientThermal"),
  temperature: TemperatureRange, // over the whole run; max carries `time`
  history: { time: number; max: number; min: number }[], // s, °C, one row per stored time
}
FatigueSummary = { ...summaryCommon("fatigue"),
  life: { min: ResultLocation | null; target: number | null; infinite: boolean },
  cycle: { amplitude: ResultLocation; mean: number; ratio: number }, // at the governing point
  factors: FatigueFactors, // 09
  curve: { material: string; source: string; meanStress: string },
  static: StaticResults,  // the solve the cycle came from
}
```

## 8. UI

The study type menu (`apps/web/src/lib/analysis-kinds.ts`, `ANALYSIS_UI`) lists both, greyed,
with the same "not available in this build yet" row wave 0 gave the other stubs.

## 9. Verification

None new. `bun run bench` must give byte-identical `benchmarks/report.json`.

## 10. Tests at module boundaries

- `test/no-kind-switch.test.ts` passes unchanged (the new types add no comparisons).
- The type-level test that adds a sixth type under `// @ts-expect-error` becomes an eighth type.
- `apps/server/test/run-check-agree.test.ts`: `study.set {analysis: {type: "fatigue"}}` then
  `study.run` refuses with the same `AnalysisNotAvailable` that `study.check` lists.
- `packages/study/test/file.test.ts`: a v3 file opens and saves in the current version with a
  `thermal` item round-tripping; a file one version newer is refused with the "newer Loadpath"
  message.
- `study.set {"minLife": "1e6"}` on a static study fails `InvalidCommand` naming the static
  criteria; on a fatigue study it is accepted.
- Gallery coverage: each new union member has a state (`test/gallery-coverage.test.ts`).
- `packages/mcp/test/agent-interface.test.ts` passes with the trims in the README's "Tool budget" section.

## 11. Files touched and owned

Owns for this commit only: `packages/contracts/src/analysis.ts`, `results.ts` (stub schemas and
check ids), `geometry.ts` (`ITEM_KINDS`), `units.ts` (`time`), `errors.ts`/problem codes,
`packages/study/src/analysis-kinds.ts` (two stub entries, `thermal` keys), `file.ts` (decode
members in the shared version, interface I3), every per-layer table's two stub lines (`steps.ts` none, `kinds.ts`,
`analysis-text.ts`, `analysis-sections.ts`, web `analysis-kinds.ts`, `fields.ts` presentation
stubs), `benchmarks/src/cases.ts` (metric field kinds), `apps/web/src/gallery/coverage.ts`.

## 12. Dependencies and effort

Depends on wave 0 (landed). Must land before every other spec here. Coordinates `ITEM_KINDS` and
the v4 bump with the assemblies specs (they add `connector` and `contact`): one commit adds all
three item kinds, or they land one after the other. **Effort: S.**

## 13. Open questions

1. Is "Transient thermal" a separate study type (this spec) or a setting on Thermal? A separate
   type keeps the summary shape and verdict per type clean; a setting keeps the menu shorter.
2. Agree interface I3 (README): the thermal item joins the assemblies' v4 when that has not
   shipped. Is shipping v4 with bodies, idealisation and thermal items in one release acceptable?

## Reconciled

This spec landed with the loads and assemblies foundations as one refactor. See "Reconciled when
the three foundation specs landed together" in
[loads-elements-results/00](../loads-elements-results/00-prep-kind-registries.md). T1 is built for
`results_render` only; `view_set` and `results_list` keep their enums until their specs change
them.
