# 04 Thermal boundaries and heat loads (LD-12)

A new item kind, `thermal`, for what heats or cools a part: a fixed temperature, convection, a
heat flux, a heat power and radiation. Shared by steady thermal (05), thermal stress (07) and
transient thermal (08). Its distinctive part is **convection proposed from the environment**:
Loadpath works out the film coefficient from a published correlation for each face's
orientation and size, instead of asking for a bare h.

## 1. Goal and user story

- **Maya** has a heat sink with a 15 W power stage. She picks the base face, chooses Heat power
  15 W, then picks the fins and chooses Convection, "Still air at 25 °C". The panel says "About 6
  to 9 W/(m²·K) on these faces, from Churchill and Chu (vertical fins) and Lloyd and Moran (the
  top); worked out again from the solved temperatures." She can type her own value instead.
- **Agent:** sends
  `{"cmd": "thermal.add", "kind": "heatPower", "target": "face.bottom", "value": "15 W"}` and
  `{"cmd": "thermal.add", "kind": "convection", "target": {"query": "not -Z"}, "air": "still", "ambient": "25 °C"}`,
  then reads in `study.check`'s intent: "Cooled by still air at 25 °C on 42 faces (h from
  correlations, about 7 W/(m²·K))."

## 2. Legacy vs Loadpath route

| Legacy tools make the user...                                                                                                            | Loadpath instead...                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type a film coefficient from memory or a forum ("use 10 for air"), the single largest error in most hobby and small-team thermal models. | Offers environments in words (still air, moving air at a speed, or "I know h"), picks the correlation per face by its orientation (vertical, facing up, facing down, horizontal cylinder) and size, names the correlation, and iterates h with the solved surface temperature because natural convection depends on ΔT. |
| Apply one h to every face, although a downward-facing hot face sheds about half what an upward one does.                                 | Applies h per face from that face's own correlation; the summary lists the h used per group of faces.                                                                                                                                                                                                                   |
| Enter radiation with temperatures in °C and get a wrong answer, or forget the Stefan–Boltzmann constant.                                 | Writes radiation in absolute temperature (`*PHYSICAL CONSTANTS, ABSOLUTE ZERO`) whatever unit the user writes, and suggests radiation when the expected surface temperature makes it matter (radiation over 20 % of the convective h at that temperature).                                                              |
| Find out only after the run that heat had nowhere to go.                                                                                 | Refuses before the run with `NoHeatPath`, the thermal analogue of `UnderConstrained`: heat enters but nothing fixes a temperature or removes heat.                                                                                                                                                                      |

**What CalculiX cannot do and what stands in.** A film coefficient that depends on temperature
needs the user subroutine `film.f` (manual §7.59: the `FxNU` label), which would mean
recompiling ccx. Loadpath instead runs the heat step, recomputes h per face from that face's
mean solved temperature, and runs again (Picard iteration, at most 6 solves, stop when every h
changes by under 2 %). Heat steps are cheap (one dof per node), so this costs seconds.
Cavity radiation (surfaces seeing each other, view factors) exists in ccx but is not offered:
every radiating face sees the ambient only, and the summary says so.

## 3. Contracts

`packages/contracts/src/commands/thermal.ts` (new family file):

```ts
const ThermalTarget = supportOrLoadTarget("Faces this applies to.")

export const TemperatureBoundarySchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("temperature"),
  target: ThermalTarget,
  value: TemperatureSchema,
  name: OptionalName,
})
export const ConvectionSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("convection"),
  target: ThermalTarget,
  ambient: TemperatureSchema,
  /** Exactly one of: a film coefficient you know, or an environment Loadpath works h out for. */
  coefficient: Schema.optionalKey(quantitySchema("filmCoefficient", "positive")),
  air: Schema.optionalKey(
    Schema.Union([
      Schema.Literal("still"),
      Schema.Struct({ speed: quantitySchema("velocity", "positive") }), // "2 m/s"
    ]),
  ),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (c) =>
      (c.coefficient === undefined) !== (c.air === undefined) ||
      'Give either "coefficient" (e.g. "25 W/(m^2*K)") or "air" ("still" or {"speed": "2 m/s"}), not both.',
  ),
)
export const HeatFluxSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("heatFlux"),
  target: ThermalTarget,
  value: quantitySchema("heatFlux", "nonzero"),
  name: OptionalName, // + into the part
})
export const HeatPowerSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("heatPower"),
  /** Faces: the power enters through them, spread by area. Absent: generated in the whole part. */
  target: Schema.optionalKey(ThermalTarget),
  value: quantitySchema("power", "nonzero"),
  name: OptionalName,
})
export const RadiationSchema = Schema.Struct({
  cmd: Schema.Literal("thermal.add"),
  kind: Schema.Literal("radiation"),
  target: ThermalTarget,
  emissivity: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  ambient: TemperatureSchema,
  name: OptionalName,
})
export const THERMAL_KINDS = [
  "temperature",
  "convection",
  "heatFlux",
  "heatPower",
  "radiation",
] as const
```

`velocity` is a new dimension (m/s, km/h, ft/min; internal mm/s); it is added here with the
`units.ts` owner's agreement (00 adds `time` in the same file; if 00 has not landed, 00 adds both).

`item.update` and `item.suppress` work on thermal items as on loads. Errors: a target that
resolves to no faces is `SelectorUnresolved`; a heat power on faces whose area is zero is
impossible by construction. Two `temperature` boundaries on the same face are a problem
(`ThermalConflict`, error, naming both items), as is a temperature on a face that also has a
convection or flux (warning: the fixed temperature wins, which is usually a mistake).

**MCP.** `thermal.add` joins `SETUP_COMMAND_NAMES`, so `study_apply` gains it in its `cmd` enum
and one example (`setupExamples` takes the first catalog example): about 130 characters, paid by
the README's "Tool budget" trims. The other kinds' examples live in `commands_describe`.

## 4. ANALYSIS_KIND, item table and study file

`thermal` items are a new `ItemKind` (00). Behaviour per kind lives in one table,
`packages/study/src/thermal-kinds.ts`, mirroring how loads are described:

```ts
export const THERMAL_KIND: { readonly [K in ThermalKind]: ThermalKindInfo<K> } = {
  temperature: { label: "Temperature", fixesTemperature: true,  removesHeat: true,  sentence: ... },
  convection:  { label: "Convection",  fixesTemperature: false, removesHeat: true,  sentence: ... },
  heatFlux:    { label: "Heat flux",   fixesTemperature: false, removesHeat: (v) => v < 0, sentence: ... },
  heatPower:   { label: "Heat power",  fixesTemperature: false, removesHeat: (v) => v < 0, sentence: ... },
  radiation:   { label: "Radiation",   fixesTemperature: false, removesHeat: true,  sentence: ... },
}
```

Pre-solve, in `checks.ts` through `requiresItems(analysis, "thermal")` and this table:

- `NoThermal` reuses the `NoLoads` pattern: "Nothing heats or cools the part."
- `NoHeatPath` (error, steady types only): no item fixes a temperature or removes heat. Fix
  suggests convection in still air on the largest exposed faces (a `thermal.add` with `air:
"still"`, `ambient: "20 °C"`).
- `SuspiciousMagnitude` covers heat: a heat flux above 1 MW/m² or a power implying more than
  1 MW/m² over its faces, a film coefficient above 50,000 W/(m²·K) (boiling water is about
  10⁴), an ambient below absolute zero (refused at parse).

History sentences: "Added Convection-1: still air at 25 °C on the fins (42 faces)"; "Added Heat
Power-1: 15 W into the bottom of the base". Study file v4 stores thermal items like loads, with
`createdBy`. Changing a study to Static keeps them (`thermal: "ignored"` keeps items, it only
leaves them out of the solve; `study.copy` drops them with the sentence "a static study does not
use thermal boundaries").

## 5. Mesher needs

None beyond the static mesh. Face element sets per target already exist
(`faceElementFaces`), and patches (LD-13) work for thermal targets as for loads, so a 10 × 10 mm
chip footprint on a face is a patch.

## 6. Solver deck

`packages/solver-calculix/src/thermal-loads.ts` (new) compiles thermal items into the heat step's
cards (05 writes the step):

```
*PHYSICAL CONSTANTS, ABSOLUTE ZERO=-273.15, STEFAN BOLTZMANN=5.670374E-11
...
*STEP
*HEAT TRANSFER, STEADY STATE
*BOUNDARY
T1, 11, 11, 80.
*DFLUX
EFLUX1, S2, 0.15
EALL, BF, 0.0021
*FILM
EFILM1, F3, 25., 7.2E-03
*RADIATE
ERAD1, R1, 25., 0.85
...
*END STEP
```

- **Units.** Temperatures in °C (the internal unit), so `ABSOLUTE ZERO=-273.15`; σ in the internal
  system (mm, s, mW) is 5.670374e-8 W/(m²·K⁴) = 5.670374e-11 mW/(mm²·K⁴). Heat flux is in mW/mm²
  (1 W/m² = 1e-3 mW/mm²), film coefficient in mW/(mm²·K) (1 W/(m²·K) = 1e-3), body heat in
  mW/mm³. The deck writes the parsed internal value from `units.ts`; nothing converts by hand.
- **Face labels.** `*DFLUX` `Sx`, `*FILM` `Fx` and `*RADIATE` `Rx` take ccx's tetrahedron face
  numbers (manual §7.59: face 1 = nodes 1-2-3, 2 = 1-4-2, 3 = 2-4-3, 4 = 3-4-1). The mesher's
  `[elem, localFace]` pairs are mapped through one table, `CCX_TET_FACE`, with a single-element
  test deck per face (section 10), because a wrong label silently heats the wrong face.
- **Heat power on faces** is a uniform `Sx` flux of P/A, A the target's curved area from the same
  quadrature `loads.ts` uses; **in the body** it is `BF` = P/V. The applied total is checked
  against P before the run (a test, and the heat balance after).
- **Fixed temperature** is `*BOUNDARY` dof 11 on the target's nodes.
- **Convection with `air`** writes one `*FILM` element set per face group with that group's
  current h, updated each Picard pass.

**Convection correlations** (`packages/study/src/convection.ts`, pure, browser-safe). Air
properties at the film temperature (Tsurface + Tambient)/2 from formulas, not tables:
density from the ideal gas law at 101.325 kPa, viscosity from Sutherland's law (Sutherland,
_Phil. Mag._ 36 (1893) 507–531; constants as in White, _Viscous Fluid Flow_), conductivity from
Sutherland's form for k, Pr = 0.71, β = 1/T_film. Per face group:

| Face                                               | Correlation                                                                                                     | Length scale               |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Vertical (normal within 30° of horizontal)         | Churchill and Chu, _Int. J. Heat Mass Transfer_ 18 (1975) 1323–1329, full range                                 | Face height along gravity  |
| Facing up and hotter than air (or down and colder) | Lloyd and Moran, _J. Heat Transfer_ 96 (1974) 443–447: Nu = 0.54 Ra^¼ (10⁴–10⁷), 0.15 Ra^⅓ (10⁷–10¹¹)           | Area / perimeter           |
| Facing down and hotter (or up and colder)          | Nu = 0.52 Ra^⅕ (10⁴–10⁹), as given in Incropera et al., _Fundamentals of Heat and Mass Transfer_, 7th ed., §9.6 | Area / perimeter           |
| Horizontal cylinder (a boss, a pipe)               | Churchill and Chu, _Int. J. Heat Mass Transfer_ 18 (1975) 1049–1053                                             | Diameter                   |
| Moving air over any face                           | Laminar flat plate, Nu = 0.664 Re^½ Pr^⅓ (Re < 5×10⁵), else mixed, Incropera §7.2                               | Face length along the flow |
| Other curved faces                                 | The vertical-plate correlation with the face's height, flagged "approximate" in the summary                     | Height                     |

"Up" is the study's up axis (`up-axis.ts`, already in the study), which the panel shows. Moving
air needs a direction: it defaults to across the part's longest horizontal extent and the panel
says so. Outside a correlation's Rayleigh range the nearest valid form is used and the face group
is flagged. Every h used is reported with its correlation's short name.

## 7. Results, plots, verdict and trust checks

Thermal items have no verdict of their own; their results are rows of the thermal summary's
`boundaries` table (05): heat through each item, W, positive into the part, plus for convection
`{ hMin, hMax, correlation }`. A Picard loop that has not settled after 6 passes is a `solver`
warning naming the face group.

## 8. UI

- Command bar: in a thermal study, "External Loads" becomes "Thermal Loads" with Temperature,
  Convection, Heat Flux, Heat Power, Radiation (glyphs: a thermometer, wavy arrows, a flux arrow,
  a filament, rays; drawn in an orange `--thermal` token that passes the viewport contrast floors).
- Convection panel: target chip box; "Ambient" field; a segmented choice "Still air · Moving air ·
  I know h". Still air shows the h range Loadpath expects for the picked faces at a guessed ΔT of
  30 K, worded as an estimate; moving air asks for a speed; I know h shows the coefficient field.
  Each choice has one hover sentence naming its source.
- Radiation panel: emissivity field with a short list of cited presets is not offered in this
  spec (see open questions); the hover says "0 is a perfect mirror, 1 a black body".
- Tree: a "Thermal Loads" folder listing items, hidden when empty.

## 9. Verification

Verified through 05's cases (each uses these items): fixed temperatures (`plane-wall-conduction`),
convection with a given h (`fin-convection`), heat power (`heat-generating-slab`), radiation
(`radiating-plate`). The correlations are checked by unit tests against the papers' own worked
values where published and against Incropera's examples by formula, not by copying tables.

## 10. Tests at module boundaries

- `packages/solver-calculix/test/thermal-faces.test.ts`: for each of the 4 tet faces, a one-element
  heat deck with `*DFLUX Sx` on that face; the reaction heat appears at that face's three corner
  and three mid-edge nodes only (catches a wrong `CCX_TET_FACE`).
- `packages/study/test/convection.test.ts`: each correlation against its paper's closed form at
  three Rayleigh numbers; orientation classification of synthetic faces; the up axis respected.
- `apps/server/test/thermal-items.test.ts`: `thermal.add` each kind round-trips through save and
  open; history sentences have no face ids; `NoHeatPath` refuses the run and `study.check` lists it
  (`run-check-agree.test.ts` case).
- Agent parity: each thermal panel's OK maps to one `thermal.add`; the draft preview draws it.
- Gallery: one panel per kind, the glyphs, `NoHeatPath` in the problems list.

## 11. Files touched and owned

Owns: `packages/contracts/src/commands/thermal.ts`, `packages/study/src/thermal-kinds.ts`,
`convection.ts`, `packages/solver-calculix/src/thermal-loads.ts`, the thermal panels and glyphs in
`apps/web` (a `THERMAL_UI` table beside `SUPPORT_UI` in `item-kinds.tsx`), the `--thermal`
viewport token. Edits: `commands.ts` (compose the family), `checks.ts` (two problems), `units.ts`
(velocity).

## 12. Dependencies and effort

Depends on 00 (item kind). Precedes 05, 07, 08. **Effort: M.**

## 13. Open questions

1. Emissivity presets ("anodised aluminium", "polished aluminium", "painted") need cited values;
   are textbook tables (Incropera Table A.11) an acceptable source for a handful of values, as
   MIL-HDBK-5J is for the material library?
2. Forced convection by fans and liquid cooling (water, oil) are left out; is moving air enough
   for the first release?
