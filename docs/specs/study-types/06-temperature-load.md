# 06 Uniform temperature load in a static study (LD-11)

A static study can say "the whole part is at 120 °C" (it was assembled at 20 °C): thermal
expansion against the supports, with no heat solve. The cheapest thermal stress there is, and
the one most users actually need (a bracket in a hot enclosure, an aluminium part bolted to
steel at two holes).

## 1. Goal and user story

- **Maya** adds Temperature 120 °C to her static bracket study. The verdict reads "Holds: safety
  factor 2.4 against a target of 2." with the note "Most of the stress comes from the fixed bolt
  holes stopping the part growing 0.13 mm. If the bolts can slip in their holes, hold one hole
  pinned and the other sliding to see the stress without that restraint."
- **Agent:** `{"cmd": "load.add", "kind": "temperature", "value": "120 °C"}` (reference 20 °C by
  default), runs, and reads the note and `thermal.share` to explain the stress source.

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                          | Loadpath instead...                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Set a "reference temperature at zero strain" in a separate options dialog, often left at a default the user never saw. | Keeps the reference on the load itself, says it in the history sentence and the intent line ("Heated uniformly from 20 °C to 120 °C, ΔT 100 K"), and refuses a load equal to its reference as pointless.                                                                                                                                                                       |
| Read a huge stress at fixed faces and either panic or ignore it.                                                       | Measures how much of the governing stress comes from the temperature alone (a temperature-only step before the combined one, in the same ccx run) and, when it is mostly the supports resisting expansion, says so with a concrete fix. Rigid fixtures are an idealisation; for thermal loads the idealisation is often the whole answer, which is the thing to tell the user. |
| Mix °C, K and °F in the reference and the load.                                                                        | Parses every temperature at the boundary into °C (`TemperatureSchema`), compares ΔT in kelvin, and writes the user's own text back in history.                                                                                                                                                                                                                                 |

What CalculiX cannot do and what stands in: nothing missing. `*TEMPERATURE` in a mechanical step
plus `*INITIAL CONDITIONS, TYPE=TEMPERATURE` and `*EXPANSION` is the documented route (manual
§7.131, §7.77, §7.57).

## 3. Contracts

`packages/contracts/src/commands/loads/temperature.ts` (new; the loads-elements-results refactor
`00-prep-kind-registries` splits `commands/load.ts` into per-kind files and reserves the
`"temperature"` line in `LOAD_KINDS` for this spec):

```ts
export const TemperatureLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("temperature"),
  /** The whole part's temperature in service. */
  value: TemperatureSchema,
  /** The stress-free temperature (assembly). Default "20 °C". */
  reference: Schema.optionalKey(TemperatureSchema),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (l) =>
      l.reference === undefined ||
      l.reference.value !== l.value.value ||
      "The temperature equals its reference, so nothing expands. Give the service temperature.",
  ),
)
```

No target: a uniform temperature applies to the whole part (per-body temperatures wait for the
material-per-body table of the assemblies specs; then `target` takes a body). At most one
temperature load per study: a second is `InvalidCommand` with a fix that updates the first.

`StaticSummary` gains, beside `reactions` (in the static results, `contracts/src/results.ts`'s
`STATIC_RESULTS`, one optional key):

```ts
thermal: {
  deltaT: number                    // K
  freeGrowth: number                // mm: α ΔT × the part's diagonal, what an unheld part would grow
  /** Share of the governing von Mises due to the temperature alone, 0..1. */
  share: number
  /** Supports whose reactions come mostly from the temperature (> 50 % of their magnitude). */
  restraining: { itemId: string; name: string; force: number }[]
} | null
```

MCP: after the loads refactor `setupExamples` keeps one example per command, so a new load kind
costs nothing in `study_apply`; its gloss goes in the kind's `when` (printed by
`commands_describe`) and a paragraph in `skill/sections/kinds/temperature.md`.

## 4. ANALYSIS_KIND and study file

No new type. Load-kind behaviour (labels, sentence, which types use it) lives in the loads
folder's per-kind registries (`00-prep-kind-registries` §3.7), one file per kind: the `temperature` kind is used by `static` and
`thermalStress` (07 adds it to the heat field), ignored by `modal` and refused by `buckling`
(manual §6.9.4: temperature loading is not allowed in a linear buckling step; the problem says
so and suggests a static study). That is a per-kind `analyses` list in the loads table, not a
switch on the type.

Pre-solve: `NoExpansion` (01) when the material has no expansion coefficient. A temperature load
alone counts as a load for `NoLoads`. Study file v4 stores it like any load.

## 5. Mesher needs

None.

## 6. Solver deck

In `deck.ts` (model) and `writeStaticBlock` (step), written only when the load is present, so
every existing deck is byte for byte unchanged (shown as one step; with the thermal share below
it is two):

```
*MATERIAL, NAME=M1
*ELASTIC
69000., 0.33
*EXPANSION, ZERO=20.
2.36E-05
*SOLID SECTION, ELSET=EALL, MATERIAL=M1
*INITIAL CONDITIONS, TYPE=TEMPERATURE
NALL, 20.
*STEP
*STATIC, SOLVER=PASTIX
*CLOAD
...
*TEMPERATURE
NALL, 120.
*NODE FILE
U
*EL FILE
S, NOE
...
*END STEP
```

`*INITIAL CONDITIONS` takes the reference (T0); `*TEMPERATURE` the service value. With constant
α the thermal strain is α(T − T0) (manual §7.57, eq. 894). `ZERO` equals the reference, which is
also right if α ever becomes temperature dependent (01's open question).

**The thermal share.** CalculiX solves one load state per step. When a temperature load is
present, the deck has two static steps: the first with `*TEMPERATURE` only, the second adding the
mechanical `*CLOAD` and `*DLOAD` (temperatures carry over, manual §7.131 `OP=MOD`). The second
step is the result; the first gives the temperature-only stress at the governing point (`share`
= its von Mises over the combined von Mises there) and the per-support reactions that make
`restraining`. ccx factorises the stiffness again in each step, so this roughly doubles solve
time, and it is written only when a temperature load exists. The step-1 output is read with
`*NODE FILE` and `*EL FILE` in both steps; the reader takes the last step as the result.

## 7. Results, plots, verdict and trust checks

The verdict is static's. Notes, from `thermal`:

- `share > 0.5` and a restraining support: "Most of the stress comes from Fixed-1 stopping the
  part growing 0.13 mm. If the part can slide there, use a sliding support to see the stress
  without that restraint." `fix`: `item.update` of that support to `sliding` where its faces are
  flat (or `pinned` for a hole), as a suggestion only.
- `share < 0.1`: "The 100 K temperature rise adds little stress here."
- Always: "Uniform temperature 120 °C, stress-free at 20 °C; temperature gradients are not
  modelled (use a thermal stress study)."

Equilibrium: the temperature adds no applied force, so the equilibrium check runs on the
mechanical loads; the reactions of a self-equilibrated thermal state sum to zero by
construction, which the check confirms (a thermal-only study with residual > 0.1 % of the
reaction magnitudes fails as usual; the scale is the reaction sum since nothing is applied).

## 8. UI

Load panel: "Temperature" card; one row "Temperature" and one row "Stress-free at" (default
20 °C, its reason on hover). Glyph: a small thermometer at the part's centre, in the load
colour. Tree label "Temperature-1, 120 °C".

## 9. Verification

| Case                     | Model                                                                                                                                   | Reference                                                                                 | Tolerance                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------- |
| `bar-free-thermal`       | Steel bar 100 × 10 × 10 mm held statically determinately by three sliding supports on the −X, −Y and −Z faces; heated 20 → 120 °C       | Zero stress; δx = αΔT·L (Timoshenko and Goodier, _Theory of Elasticity_, 3rd ed., ch. 13) | 2 % (δ); stress below 0.1 % of EαΔT |
| `bar-fixed-ends-thermal` | Same bar, both end faces held by sliding supports (axial restraint only, lateral free), plus one sliding on −Y and −Z for rigid motions | σx = −EαΔT uniform (Timoshenko and Goodier, ch. 13)                                       | 5 %                                 |
| `bar-fixed-ends-clamped` | Both end faces fixed (lateral restraint too)                                                                                            | σx = −EαΔT at mid-length only; the probe is at x = L/2, 2.5 depths from each end          | 5 %                                 |

The sliding-only cases use existing support kinds, so the closed forms hold exactly.

## 10. Tests at module boundaries

- `packages/solver-calculix/test/deck.test.ts`: every existing deck snapshot unchanged; a deck with
  a temperature load has the four cards and the second step.
- `apps/server/test/temperature-load.test.ts`: the free bar has zero stress and the right growth;
  the fixed bar's `share` is 1 and the note names the supports; a buckling study with a temperature
  load is refused in `study.check` and `study.run` alike.
- `study.check` intent line for the load; history sentence "Added temperature: whole part at
  120 °C, stress-free at 20 °C (ΔT 100 K)".

## 11. Files touched and owned

Owns `commands/loads/temperature.ts` and the temperature file in each per-kind registry of the
loads refactor (§3.7 there), the `"temperature"` line in `LOAD_KINDS`,
the temperature cards in `deck.ts` and `static-step.ts`'s `writeStaticBlock` (gated on the load),
`apps/server/src/pipeline/thermal-share.ts` (new), the load panel card. One optional key in
`STATIC_RESULTS`.

## 12. Dependencies and effort

Depends on 00, 01 (expansion) and the loads folder's `00-prep-kind-registries` (per-kind files).
Independent of the heat solver: can land before 05.
**Effort: S.**

## 13. Open questions

1. Default reference 20 °C, or ask every time? Room temperature is the usual assembly temperature
   and the history sentence always shows it.
2. Should "the supports cause most of the stress" ever change the verdict, or only add the note?
