# Company standards

A company standards file writes down your team's engineering rules once. The app and every
agent driving it then follow them. It is a plain JSON file named `loadpath.standards.json`
(`loadpath.standards.jsonc` if you want comments).

## Where it goes

Put the file in the folder that holds your studies, or in any folder above it. Loadpath walks up
from the study's folder and uses the first file it finds, so a team folder's file covers every
project inside it, and a project can carry its own.

To use one file everywhere instead, choose it in the desktop app: open the command palette, run
**Settings**, and press **Choose…**. The app remembers the choice. **Open** opens the file in
your editor.

## An example

[`examples/standards/loadpath.standards.json`](../examples/standards/loadpath.standards.json) is
the file of a made-up company, Northbeam Engineering:

```json
{
  "name": "Northbeam Engineering standards",
  "version": "3",
  "minimumSafetyFactor": { "default": 2.0, "buckling": 3.0 },
  "materials": {
    "company": [
      {
        "id": "nb-6061-t6-plate",
        "name": "6061-T6 plate (NB-M-12)",
        "E": "68.9 GPa",
        "nu": 0.33,
        "density": "2.70 g/cm^3",
        "yield": "240 MPa",
        "ultimate": "290 MPa",
        "source": "Northbeam material spec NB-M-12 rev C, table 2"
      }
    ],
    "forbid": ["pla", "petg", "abs"]
  },
  "require": { "meshConvergence": true, "trust": "trusted with caveats" },
  "mesh": { "maxElementSize": "5 mm" },
  "report": {
    "company": "Northbeam Engineering",
    "documentPrefix": "NB-FEA-",
    "checkedBy": true,
    "units": ["mm-N-MPa"]
  }
}
```

Only `name` and `version` are required. Every other part is optional.

## What each part does

- **`minimumSafetyFactor`**: the least safety factor a study may be judged by. `default` covers
  every type that has no number of its own, and `static`, `thermalStress` and `buckling` (its
  load factor) set their own. `fatigue` sets a fatigue study's least fatigue safety factor (how
  far every load could rise and still last the required cycles); `default` does not cover it. A study with no target is judged by this minimum. You may set a
  lower target. The study then shows "Below your company's minimum safety factor of 2.0", and if
  the result is also below the minimum, the verdict says "Holds, below company standard" instead
  of "Holds".
- **`materials.company`**: your own materials, listed beside the built-in library in the material
  picker and in the study snapshot agents read. Give each one an id of your own, its values with
  units, and `source`, which the report prints. A material for fatigue studies also needs
  `ultimate` and `fatigue`: an endurance limit (`{"kind": "endurance", "limit": "310 MPa", "f":
0.86, "source": "..."}`), a Basquin fit (`{"kind": "basquin", "coefficient", "exponent", "from",
"to", "source"}`) or measured points (`{"kind": "points", "points": [["1e3", "560 MPa"], ["1e6",
"310 MPa"]], "source"}`), each with where the data come from.
  units, and `source`, which the report prints. Thermal studies also read the optional
  `conductivity` ("167 W/(m*K)"), `expansion` ("23.6e-6 /K"), `specificHeat` ("896 J/(kg*K)")
  and `thermalReference` (the temperature those values hold at, "20 °C" when left out). A
  material may also carry `plastic`, its true stress-strain curve past yield with its own source
  (`{"points": [{"stress": "240 MPa", "strain": 0}, {"stress": "290 MPa", "strain": 0.08}],
"source": "NB-M-12 rev C, figure 4"}`), so a study with plasticity can use it; without one,
  such a study is refused.
- **`materials.forbid`**: built-in materials your team does not use, by id. They leave the
  picker, and a study that uses one shows a warning that names your materials instead.
- **`require.meshConvergence`**: a result is not trusted until a mesh-convergence study has been
  run on it (Check mesh independence in the Run tab). Until then the result is marked as trusted with caveats,
  and the check names the fix.
- **`require.trust`**: the least trust a result needs, `"trusted"` or `"trusted with caveats"`.
- **`mesh.maxElementSize`**: the largest element size allowed. A coarser mesh shows a warning
  that offers the size to use.
- **`report`**: what reports print. `company` goes in the header, `documentPrefix` starts the
  document number (prefix, date and the study file's fingerprint, such as
  `NB-FEA-20261209-3fa2c1`), and `checkedBy: true` adds a line to sign. `units` lists the unit
  systems your reports may use. This version writes every report in mm, N and MPa, so any other
  choice is listed as a deviation.

## What you see

- The Targets panel names the standards in one line, for example "Northbeam Engineering
  standards v3 apply".
- Every report (HTML, PDF and Word) has a Company standards section. It gives the name, the
  version, the file's sha256 and every deviation, or says there were none.
- The study file records which standards it was saved under. If the file has changed when you
  reopen the study, Loadpath says so, and results judged under the old file are marked out of
  date until you run again.

## When the file has a mistake

A file Loadpath cannot read never stops your work. The study uses Loadpath's built-in defaults,
and the Targets panel, Settings and the problems list say what is wrong in one line, with the
field in words:

> Company standards not applied: the minimum safety factor must be a number (it says "two").
> Open file

**Open file** opens it in your editor; Settings also has **Show in Finder**. The fix applies
within a few seconds of saving.
Field names are checked too, so a misspelt rule is reported, never silently ignored.

## Agents

Agents need nothing extra. `study_snapshot` lists the standards in force, the minimum safety
factor and the company materials with their values, and its JSON form carries the whole file. An
agent can assign a company material, but cannot choose which standards file applies: only you
can. When the file has a mistake, agents also get its full path and the field's JSON name.
