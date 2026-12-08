# 51 · Unit and value sanity checks on what people type

Extends the pre-solve checks (ARCHITECTURE "Pre-solve checks", `SuspiciousMagnitude` in
`packages/study/src/checks.ts`) to materials and part size, and makes the load checks say which
unit slip they suspect. Effort **S/M**. Lane: materials (after 50; touches `checks.ts`, which
lane A also edits, in a different function).

## 1. Goal and user story

- **Ravi** types a custom aluminium with density "2700 g/cm^3". He meant kg/m³. Today the
  gravity load is 1000 times too heavy and nothing says so. After this, the material is refused
  as he enters it: "No solid is denser than about 23 g/cm³. 2700 g/cm³ looks like 2700 kg/m³
  (2.7 g/cm³)." The fix puts in the corrected value.
- **Lena** enters "Aluminium 6061-T6" with E = "68.9 MPa". The study check warns: "E is 68.9
  MPa. The library's Aluminium 6061-T6 has 68.9 GPa, 1000 times more. Use the library material,
  or enter 68.9 GPa." She can still run.
- **Dev** imports a STEP file from a supplier and the part is 0.18 mm across. "The part is 0.18
  mm across, and the file says its lengths are in metres. If it is a 180 mm part, re-import it
  with lengths read as millimetres."
- **An agent** reads these as `study.check` problems (`SuspiciousMaterial`,
  `SuspiciousPartSize`, `SuspiciousMagnitude`), each with a `command` that fixes the most
  likely slip. Impossible values fail the setup command itself with `InvalidCommand` and a fix.

## 2. Legacy vs Loadpath route

Legacy: units are a global setting. A density typed in the wrong unit system is taken as given,
and the user learns of it from a mass report, if they open it, or from a deflection that looks
odd. Part scale on import is a dialog people click through.

Loadpath: every value carries its unit already (`"2.7 g/cm^3"`), so the slip that is left is the
wrong unit typed with the right digits. The checks compare each value with what is physically
possible and what is plausible for its kind of material, part size and load, and name the
factor that would make it plausible. They never change a value by themselves.

## 3. The rules

Three levels:

- **Impossible**: no solid material has this value. Refused at the boundary: the command fails
  to decode, with `InvalidCommand`, the same way `nu ≥ 0.5` is refused today. It blocks, because
  there is nothing to analyse.
- **Implausible**: possible for some material, but not for the one named, or a combination of
  values no common material has. A `warning` problem. It never blocks Run.
- **Note after a run**: the results suggest a slip the inputs could not show (a part barely
  loaded, or moving far beyond small deformation). A verdict note. It never changes the outcome.

Slip factors. When a value is out of range, Loadpath tries these factors on it, and if exactly
one brings it into range, the message names that slip and the fix uses it:

| Quantity           | Factors tried  | The slip each means              |
| ------------------ | -------------- | -------------------------------- |
| Stress or modulus  | 1000, 1/1000   | MPa vs GPa, kPa vs MPa           |
|                    | 6.895, 1/6.895 | ksi typed as MPa, or the reverse |
|                    | 1e6            | Pa typed as MPa                  |
| Density            | 1000, 1/1000   | kg/m³ vs g/cm³                   |
|                    | 27.68          | lb/in³ typed as g/cm³            |
| Length (part size) | 1000, 1/1000   | m vs mm                          |
|                    | 25.4, 1/25.4   | in vs mm                         |
|                    | 10, 1/10       | cm vs mm                         |
| Acceleration       | 1000, 1/1000   | mm/s² vs m/s²                    |
| Force              | 1000, 1/1000   | N vs kN                          |

If several factors fit, the message lists them ("1000× or 25.4× too small") and no `command`
is offered: guessing would be worse than asking.

### 3.1 Materials (custom materials; library materials are already guarded by tests)

| #   | Rule                                                                                                                                                                                                | Level       | Source of the range                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | Density > 23 g/cm³                                                                                                                                                                                  | impossible  | The densest elements, osmium and iridium, are about 22.6 g/cm³. Ashby's density chart tops out there.                                                                                       |
| M2  | E > 1200 GPa                                                                                                                                                                                        | impossible  | Diamond, the stiffest bulk solid, is about 1000 to 1200 GPa (Ashby, modulus–density chart).                                                                                                 |
| M3  | √(E/ρ) > 18 km/s (the longitudinal bar wave speed)                                                                                                                                                  | impossible  | Diamond is about 17 km/s and beryllium about 12.5 km/s, the top of Ashby's chart. This catches a density 1000 times too small: steel at 7.85 kg/m³ entered as 0.00785 g/cm³ gives 160 km/s. |
| M4  | The name matches a library material (`searchMaterials`, its best hit, the same search a person and an agent use) and E, density or yield differs from that row's value by more than a factor of 1.5 | implausible | The 72 cited metal rows (`material-rows*.ts`, spec 50)                                                                                                                                      |
| M5  | The name matches a library family (e.g. "steel", "aluminium", "titanium") but not one row, and E or density is outside that family's range                                                          | implausible | The family ranges, moved from `contracts/test/materials.test.ts` into `contracts/src/material-ranges.ts` so the test and this check read one table                                          |
| M6  | Yield / E above 0.1                                                                                                                                                                                 | implausible | Ashby's strength–modulus chart: the yield strain of metals and engineering polymers is below about 0.05. Above 0.1 is only elastomers, which a linear analysis cannot treat.                |
| M7  | Yield / E below 1e-4                                                                                                                                                                                | implausible | The same chart. The softest annealed pure metals (lead, O-temper aluminium) sit near 2e-4 to 5e-4.                                                                                          |
| M8  | Poisson's ratio ≥ 0.49                                                                                                                                                                              | implausible | Near-incompressible. Rubber-like (Greaves et al. 2011). C3D10 is a displacement element, which stiffens and gives unreliable stress as ν approaches 0.5. The warning says so.               |
| M9  | Poisson's ratio below 0.1, or a metal (M4/M5 match) outside 0.25 to 0.37                                                                                                                            | implausible | Greaves et al. 2011: metals cluster at 0.25 to 0.37, polymers 0.33 to 0.45, and values near zero are cork-like. 0.03 is usually 0.3 mistyped.                                               |
| M10 | E below 1 MPa                                                                                                                                                                                       | implausible | Softer than rubber (Ashby).                                                                                                                                                                 |

M1 to M3 are refinements on `CustomMaterialSchema`: M1 and M2 on the fields, M3 a filter on the
struct. Validation then lives at the boundary, where the schema already bounds `nu`. M4 to M10
are `study.check` rules. They need the library and the name, which are not the schema's
business, and a person may mean an unusual value.

Messages, each with the fix in the same sentence:

- M1: "No solid is denser than about 23 g/cm³. 2700 g/cm³ looks like 2700 kg/m³ (2.7 g/cm³)."
- M3: "A density of 0.00785 g/cm³ with E of 200 GPa is stiffer for its weight than any solid.
  0.00785 g/cm³ looks like 7.85 kg/m³ entered for 7.85 g/cm³."
- M4: "E is 68.9 MPa. The library's Aluminium 6061-T6 has 68.9 GPa, 1000 times more. Use the
  library material, or enter 68.9 GPa." `command`: `material.assign` with the library id (the
  first choice; a cited value beats a corrected typed one).
- M6: "Yield is 276 MPa and E is 69 MPa: the part would stretch 400 % before yielding, as rubber
  does. E of 69 MPa looks like 69 GPa." `command`: the custom material with E × 1000.
- M8: "Poisson's ratio 0.495 is nearly incompressible. These elements give unreliable stress
  there. Use 0.49 or less unless the material is rubber-like, which a linear analysis does not
  model well."

### 3.2 Loads

| #   | Rule                                                                                                       | Level       | Today                                                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L1  | Pressure above 1000 MPa                                                                                    | implausible | exists (`MAX_PLAUSIBLE_PRESSURE_MPA`). Adds the slip factor.                                                                                                                                                                   |
| L2  | Force / loaded area above 100 × yield                                                                      | implausible | exists (`MAX_STRESS_TO_YIELD`). Adds the slip factor. Average traction is a lower bound on the peak (bending and concentration add to it), so this direction is safe to flag.                                                  |
| L3  | With no yield strength: force / loaded area above E / 100 (a membrane strain over 1 %)                     | implausible | new: today L2 is skipped without a yield                                                                                                                                                                                       |
| L4  | Acceleration above 100 g                                                                                   | implausible | exists (`MAX_PLAUSIBLE_ACCELERATION`)                                                                                                                                                                                          |
| L5  | Acceleration below 0.01 g                                                                                  | implausible | new. "Gravity of 9.81 mm/s² is a thousandth of standard gravity. Did you mean 9.81 m/s²?" `command`: `item.update` to "9.81 m/s^2" when the slip is the 1000 factor.                                                           |
| L6  | After a run: the minimum safety factor is at the cap (1000), i.e. the trusted peak is under 0.1 % of yield | note        | new. "The highest stress is under 0.1 % of yield. If the part should be working hard, check the load's unit (N or kN)." Force/area cannot show this pre-solve, because bending can make the peak much higher than the average. |
| L7  | After a run: the largest displacement is above 10 % of the part's bounding-box diagonal                    | note        | new. "The part moves 43 mm, 18 % of its size. A linear analysis cannot follow that. Check the load and modulus units. If they are right, the real part would deform beyond this model."                                        |

L1 to L5 stay `SuspiciousMagnitude` warnings. Their messages change only by naming the factor
("…; a thousandth of it, 10 kN, would be 0.9 × yield"). L6 and L7 go in `verdict.notes` with a
`fix` pointing at the largest load's `item.update`. They are not quality checks, because a
lightly loaded part and a flexible part are both real.

Torque, remote mass, heat and elastic supports have their own rules in specs 02, 05, 09 and
study-types 04. They reuse the slip-factor helper from §3 so they all word a slip the same way.

### 3.3 Part size on STEP import

| #   | Rule                                                                                                                                 | Level                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| G1  | Bounding-box diagonal below 1 mm or above 20 m                                                                                       | implausible (`SuspiciousPartSize`)                        |
| G2  | The file's declared length unit, read from its header, is reported with every import, so G1's message can say "the file says metres" | information on `geometry.import`'s reply (`declaredUnit`) |

The STEP header states the length unit as an ISO 10303-41 unit entity: `SI_UNIT(.MILLI.,.METRE.)`,
`SI_UNIT($,.METRE.)`, or a `CONVERSION_BASED_UNIT('INCH', …)`. Gmsh (OCC) already converts to
millimetres (`Geometry.OCCTargetUnit` in `common.py`), so the slip that remains is a file whose
declared unit is wrong, usually geometry modelled in millimetres and written as metres. Python
reads the unit entity with a regular expression over the header and data section. No
STEP library change is needed.

The fix: `geometry.import` gains `units?: "mm" | "cm" | "m" | "in" | "ft"`, "read this file's
lengths as this unit, whatever it says". It is applied with Gmsh's `Geometry.OCCScaling` (the
factor from the declared unit to the chosen one, checked by a test on a cube written in each
unit). Re-import uses the existing re-match, so supports and loads follow their faces.

Message: "The part is 0.18 mm across, and the file says its lengths are in metres. If it is a
180 mm part, re-import it with lengths read as millimetres." `command`: `geometry.import`
with the same path and `units: "mm"`, when exactly one slip factor fits.

The material line of the setup in words (`intent`) gains the part's mass once both exist
("Aluminium 6061-T6, 0.42 kg"). People know what their part weighs, and a mass a million times
off shows a size or density slip at a glance. It is not a rule, so it raises no problem.

### 3.4 Where the bands come from

Each band above is set so that **no real input in the repository trips it**. That is a test
(§10), not a hope: all 72 library rows entered as custom materials, every benchmark case
(`benchmarks/cases/*/case.json`, from the 10 mm cantilever to the 5 m deep beam) and every
example in `examples/` must raise none of these problems. The one-sided bands (impossible
values) come from the physical limits cited. The plausibility bands come from the library's own
cited rows and Ashby's charts, which are the usual reference for "what values a material of
this class can have". Ranges from a commercial tool's library are not used (CLEAN-ROOM.md).

## 4. Contracts

- `PROBLEM_CODES` gains `"SuspiciousMaterial"` and `"SuspiciousPartSize"` (spec 00's rule:
  declared once).
- `CustomMaterialSchema`: M1, M2 field checks and the M3 struct filter, each with a message that
  includes the slip and corrected value. Study files decode through the same schema (open
  question S1).
- `GeometryImportSchema` gains `units`. `GeometryImported` gains `declaredUnit: "mm" | "cm" |
"m" | "in" | "ft" | "other" | null`.
- New `contracts/src/material-ranges.ts`: the family ranges (E, density, expansion, conductivity,
  and Poisson's ratio added), and `slipFactor(value, range, quantity)` returning the single
  fitting factor, several, or none. It is shared by `checks.ts`, the schema messages and specs
  02, 05 and 09.

## 5. Study file

No new fields. `units` is recorded in history with the import, so a re-open re-reads the file
the same way.

## 6. Mesher and solver

`common.py` `load_step` takes the scaling factor and returns the declared unit. No deck change.

## 7. Results, verdict and trust impact

L6 and L7 add verdict notes. Nothing else changes after the solve. A warning left in place does
not mark results untrusted: the person may have meant it. The report's setup section lists any
warnings that were present when the run started, so a reviewer sees "E is 68.9 MPa, flagged as
implausible" next to the numbers.

## 8. UI and agents

- **App**: the material dialog shows M1 to M3 inline under the field as the person types (the
  same schema message) and disables Apply. M4 to M10 show in the problems list with an Apply
  fix button, as other problems do. Import shows the declared unit next to the size ("180 mm
  across, file in mm"). G1 offers "Read as millimetres" (and the other fitting units) as
  buttons.
- **Agents**: no new tool. Problems arrive in `study_apply`'s reply (it includes the check
  result) and in `study_check`, with `command` when one fix is clear. `geometry_import` gains
  the `units` property: about 110 characters, within the `TOTAL` cap. Refused materials return
  `InvalidCommand` naming `commands[i].custom.density` and the corrected value.
- `agent-parity.test.ts`: the "Read as millimetres" button maps to `geometry.import {units}`.

## 9. Verification

| Input                                                                             | Expected                                                                                                  |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Each of the 72 library materials entered as a custom material with its own values | No problem, no refusal                                                                                    |
| Every `benchmarks/cases/*` script and every `examples/*` study                    | None of the new problems. L1 to L5 unchanged from today.                                                  |
| Steel with density "7850 g/cm^3"                                                  | Refused (M1), message names 7.85 g/cm³                                                                    |
| Steel with density "7.85 kg/m^3"                                                  | Refused (M3), message names 7.85 g/cm³                                                                    |
| Steel with density "0.284 g/cm^3" (lb/in³ value)                                  | Refused (M3: 26.5 km/s). Of the density factors only 27.68 fits (7.86 g/cm³), so the message names lb/in³ |
| "Aluminium 6061-T6" with E "68.9 MPa"                                             | M4 and M6. `command` is the library assignment                                                            |
| "Steel" with E "29000 MPa" (ksi typed as MPa)                                     | M5 names the 6.895 factor (29,000 ksi = 200 GPa)                                                          |
| A custom "Rubber" with nu 0.495, E 2 MPa, no yield                                | M8 only                                                                                                   |
| ν = 0.03 on "Steel 1020"                                                          | M9                                                                                                        |
| Cantilever with "100 kN" tip load                                                 | L2 with the 1000 factor (today's warning, new wording)                                                    |
| Gravity "9.81 mm/s^2"                                                             | L5 with `command`                                                                                         |
| Cantilever with "0.1 N"                                                           | No pre-solve problem. After the run, L6 note                                                              |
| A 2 mm thick plate with E "210 MPa" under 1 kN                                    | M4/M5 before the run; L7 after it if run anyway                                                           |
| `examples/l-bracket.step` re-written with its unit entity changed to metres       | G1 with the 1000 factor, `command` re-imports with `units: "mm"`, and supports re-match                   |
| The same part re-written in inches with geometry scaled                           | No problem; `declaredUnit: "in"`, size correct                                                            |

## 10. Tests

- `contracts/test/material-ranges.test.ts`: `slipFactor` on each row of the factor table,
  including ambiguous cases returning several factors.
- `contracts/test/materials.test.ts`: reads its ranges from `material-ranges.ts` (no copy).
- `contracts/test/custom-material.test.ts`: M1 to M3 refuse with the corrected value in the
  message. The 72 rows pass.
- `packages/study/test/checks.test.ts`: M4 to M10, L3, L5, each with message and `command`; the
  existing L1, L2 and L4 tests keep passing with the new wording.
- `benchmarks/test/no-false-alarms.test.ts`: every case and example yields none of these
  problems (§3.4).
- `mesher-gmsh/test/step-units.test.ts`: a 10 mm cube written with mm, m and inch unit entities.
  `declaredUnit` is read, and `units` scales correctly.
- `apps/server/test/run-check-agree.test.ts`: refused materials never reach a run; warnings do
  not block.
- `apps/server/test/verdict-notes.test.ts`: L6 and L7.

## 11. Files touched and owned

New: `contracts/src/material-ranges.ts`, the tests above. Edited: `contracts/src/commands/
material.ts` (refinements), `contracts/src/commands/geometry.ts` (`units`),
`contracts/src/results.ts` (two codes), `study/src/checks.ts` (`magnitudeChecks` wording, new
`materialChecks`, `partSizeChecks`), `study/src/intent.ts` (mass), `mesher-gmsh/python/common.py`
and `import_step.py`, `apps/server/src/pipeline/summary.ts` (two notes), `web` material dialog
and problems list, `mcp/src/tools/setup.ts` (`units`), ARCHITECTURE problem table.

## 12. Dependencies and effort

After 50 (the family list and rows it reads). Independent of the code lanes otherwise. **S/M**.

## 13. Open questions

- S1: A study file saved before this, with an impossible material, will no longer decode. Is
  that acceptable (proposed: yes, the file's results would be meaningless, and the error names
  the value and the fix), or should old files load with the value flagged as an error problem?
- S2: Should any implausible warning block Run until acknowledged? Today no warning blocks, and
  there is no acknowledge mechanism. Proposed: keep it that way. The report lists warnings
  present at run time (§7).
- S3: G1's upper band of 20 m: Loadpath targets parts, not buildings. Is a crane boom or a
  bridge girder in scope (raise to 100 m)?
- S4: Plastics: when spec 50's moulded plastic rows land, M4/M5 cover them automatically. Until
  then a custom "PA12" is checked only by M1 to M3 and M6 to M10. Is that enough for the first
  release?

## References

Checked against OpenAlex on 2026-12-08 unless marked otherwise.

- G. N. Greaves, A. L. Greer, R. S. Lakes and T. Rouxel, "Poisson's ratio and modern
  materials", _Nature Materials_ 10 (2011) 823–837, doi:10.1038/nmat3134. Poisson's ratio by
  material class (M8, M9).
- M. F. Ashby, _Materials Selection in Mechanical Design_ (Butterworth-Heinemann). Its
  modulus–density and strength–modulus charts give the envelopes in M1 to M3, M6, M7 and M10.
  OpenAlex matched the title and author ("likely", W2970093816, the 2005 edition record). The
  edition to cite (4th, 2011) is to be confirmed when the numbers are copied into
  `material-ranges.ts` with page references.
- The 72 cited metal rows of the Loadpath library and their sources (`material-sources.ts`,
  spec 50) for M4 and M5.
- ISO 10303-41 (STEP integrated generic resources: units). **Not verified** in OpenAlex
  (standards are not indexed); used only for the names of the unit entities, which are visible
  in any STEP file.

The physical limits (osmium's density, diamond's modulus) are textbook values given as
approximate bounds with margin. No limit depends on a third significant figure.
