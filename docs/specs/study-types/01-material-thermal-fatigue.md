# 01 Material properties for heat and fatigue (MA-5, MA-6; MA-4 deferred)

The thermal and fatigue specs need four properties the study cannot get today: thermal
conductivity, thermal expansion and specific heat for a custom material, specific heat for
library materials, and an S-N curve for a custom material. The library already carries cited
conductivity, expansion and five fatigue fits (`packages/contracts/src/material-rows.ts`:
MIL-HDBK-5J fits for 2024-T3, 6061-T6, 7075-T6 and -T651, 4130, 4340, 17-4PH H900 as
Walker-type equivalent-stress curves, and Ti-6Al-4V as a fully reversed curve). This spec adds the rest, at the boundary, with the same "no value without a source" rule.

## 1. Goal and user story

- **Maya:** picks "Aluminium 6061-T6" and switches the study to Thermal. It runs, because the
  library gives k = 167 W/(m·K) with its MIL-HDBK-5J figure. With a custom material that has no
  conductivity, the setup guide says "The material has no thermal conductivity. Enter one, e.g.
  167 W/(m·K) for 6061" and offers the field.
- **Agent:** `material.assign {"custom": {..., "conductivity": "16 W/(m*K)", "expansion":
"17.3e-6 /K", "specificHeat": "500 J/(kg*K)"}}`, or for fatigue
  `{"custom": {..., "ultimate": "620 MPa", "sn": {"points": [["1e3", "560 MPa"], ["1e6", "310 MPa"]], "ratio": -1}}}`.

## 2. Legacy vs Loadpath route

**Legacy:** a material dialog with blank cells for k, α, c; if a cell is blank the thermal solve
either errors at the solver with a cryptic message or silently uses zero. S-N curves are typed
in as point tables with no record of where they came from, the specimen condition, or the stress
ratio of the test, so the user cannot tell whether mean-stress correction was already applied.

**Loadpath:** every property used by a study type is checked before the run with a problem that
names the property and gives a sourced example value. A curve carries its stress ratio and its
conditions in words, and the fatigue spec (09) uses the ratio to decide whether a mean-stress
correction applies, so a Walker-fitted curve is never corrected twice.

## 3. Contracts

`packages/contracts/src/commands/material.ts`, `CustomMaterialSchema` gains optional keys:

```ts
conductivity: Schema.optionalKey(quantitySchema("thermalConductivity", "positive")),
expansion:    Schema.optionalKey(quantitySchema("thermalExpansion", "positive")),
specificHeat: Schema.optionalKey(quantitySchema("specificHeat", "positive")),
ultimate:     Schema.optionalKey(StressSchema),
sn: Schema.optionalKey(Schema.Struct({
  /** [cycles, stress amplitude] pairs; at least two, cycles increasing, stress decreasing. */
  points: Schema.Array(Schema.Tuple([CyclesSchema, StressSchema])).check(Schema.isMinLength(2)),
  /** The stress ratio R = Smin/Smax the data were measured at; -1 is fully reversed. */
  ratio: Schema.Finite.check(Schema.isLessThan(1)),
  /** Where the data come from, in words; shown with every fatigue result. */
  source: Schema.String.check(Schema.isMinLength(1)),
})),
```

`CyclesSchema` (from 00) parses `"1e6"`, `"2 million"` and plain integers ≥ 1 as a branded
`Cycles`. A curve whose points do not fall (stress rising with cycles) is refused at decode with
`InvalidCommand` naming the pair.

`MaterialProperties` (materials.ts) gains `specificHeat?: JoulesPerTonneKelvin | null` and the
fatigue union gains a third member for user points:

```ts
export interface PointsCurve {
  readonly kind: "points"
  /** Basquin fit S = A·N^b through the points, log-log least squares. */
  readonly a: Megapascals
  readonly b: number
  readonly ratio: number
  readonly lowest: { readonly cycles: Cycles; readonly stress: Megapascals } // no extrapolation below
}
```

`cyclesToFailure` grows the `points` case. A run-out below the lowest point is reported as "beyond
the data", never extrapolated (09 says so in words).

Library rows (`material-rows.ts`) gain `specificHeat: Cited | Missing`. Values come from public
sources only (MIL-HDBK-5J figures give C for most alloys; NIST cryogenic fits cover some at room
temperature). Rows without a source stay `Missing` with the reason. **This edits rows, which the
material-library work owns**: this spec adds the column and the `Missing` defaults; the
material-library agent fills sourced values.

## 4. ANALYSIS_KIND and study file

No ANALYSIS_KIND entry. The pre-solve checks read material properties through one table in
`packages/study/src/material-needs.ts` (new):

```ts
/** What each analysis type needs from the material, and the problem when it is missing. */
export const MATERIAL_NEEDS: { readonly [K in AnalysisType]: readonly MaterialNeed[] } = {
  static: [],
  modal: ["density"],
  buckling: [],
  thermal: ["conductivity"],
  thermalStress: ["conductivity", "expansion"],
  transientThermal: ["conductivity", "density", "specificHeat"],
  fatigue: ["fatigueCurve"],
}
```

A static study with a uniform temperature load needs `expansion` too; 06 adds that through the
load kind, not the type. The study file stores the custom material command as written, so the new
keys round-trip with no migration (absent keys decode as absent).

## 5. Mesher needs

None.

## 6. Solver deck

`packages/solver-calculix/src/deck.ts` writes, inside the existing `*MATERIAL`:

```
*CONDUCTIVITY
0.167
*EXPANSION, ZERO=20.
2.36E-05
*SPECIFIC HEAT
8.96E+08
```

Units in the internal system: conductivity in mW/(mm·K) equals W/(m·K) numerically; specific
heat in mJ/(t·K) is 1e6 × J/(kg·K) (`units.ts`). `*EXPANSION` is a total coefficient about `ZERO`
(manual §7.57: ε = α(T)(T − Tref) − α(T0)(T0 − Tref)); with a constant α, `ZERO` cancels and the
strain is α(T − T0), T0 coming from `*INITIAL CONDITIONS, TYPE=TEMPERATURE` (06). Each card is
written only when a step of the run needs it, so a static deck stays byte for byte as today.

## 7. Results, verdict and trust checks

- Problems: `NoConductivity`, `NoExpansion`, `NoSpecificHeat`, `NoFatigueData`, each an error
  with `fix` = a `material.assign` that keeps the current custom values and adds the missing one
  as a placeholder the person must confirm (the agent is told to ask, not to invent a value).
- Every summary that used a thermal or fatigue property names it and its source in `verdict.notes`
  once ("Conductivity 167 W/(m·K), MIL-HDBK-5J Figure 3.6.2.0"); a custom value reads "entered by
  you" or "entered by Claude".

## 8. UI

The material panel shows the new fields only when the study type needs them (from
`MATERIAL_NEEDS`), one row each: label, value with unit. A library material shows its value and
source on hover. An S-N curve shows as a small log-log chart with its points and its source line
under the panel title; no badges.

## 9. Verification

Not a benchmark. `packages/contracts/test/materials.test.ts`: every library value parses and
cites; a points curve through Basquin data reproduces the points within 0.1 %.

## 10. Tests at module boundaries

- `material.assign` with each new key round-trips through `study.save`/`study.open`.
- `study.check` on a thermal study with no conductivity lists `NoConductivity`; `study.run`
  refuses with the same problem (`run-check-agree.test.ts`).
- `cyclesToFailure` for a points curve below its lowest stress answers "beyond the data" (null
  with a reason), never a number.

## 11. Files touched and owned

`packages/contracts/src/commands/material.ts` (custom keys), `material-fatigue.ts` (points
curve), `materials.ts` (properties), `packages/study/src/material-needs.ts` (new),
`packages/solver-calculix/src/deck.ts` (three cards), the material panel fields in `apps/web`.
Adds the `specificHeat` column to `material-rows.ts` with `Missing` defaults only.

## 12. Dependencies and effort

Depends on 00. Shares `commands/material.ts` with the assemblies spec "material per body"
(`material.assign {target}`): land one, then rebase the other; the two edits are different keys.
**Effort: S.**

## 13. Open questions

1. Temperature-dependent properties (MA-4) are deferred: CalculiX takes a temperature column on
   each card, but the library has no cited curves yet. Is a single room-temperature value with a
   note ("properties at 20 °C; at 150 °C 6061 is about 10 % less stiff") enough for the first
   thermal release?
2. Should a custom S-N curve require `source`, or allow "unknown" with a louder note?
