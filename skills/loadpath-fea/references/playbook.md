# Loadpath FEA: how to set up, run and report a study

Loadpath answers "does this part hold, by how much, and how sure are we". You describe the part
(STEP), how it is held (supports), what it carries (loads) and what it must survive (criteria);
Loadpath meshes, solves with CalculiX and returns a verdict with a quality block. A study is static
(stress, safety factor, deflection; the default), frequency (natural frequencies), buckling (load
factors), thermal, transient thermal or thermal stress: see "Frequency and buckling studies" and
"Heat studies" below.

- Work in the app with the user: use these MCP tools, not the `loadpath` command, whenever you have
  them. When a reply says the session works without the app, tell the user nothing shows there;
  when one says the app is open now, do what it says to carry on there. The command's `--headless`
  is for CI and batch work.
- Never report a number without its quality status.
- Never invent a load, support or material the user did not give: ask, or state the assumption.
- When a request needs something Loadpath cannot model, say it is not supported; never
  approximate it with something else.

## The loop

1. `geometry_import {"path": "part.step"}`: read the reply. It lists holes and bosses with
   diameter, axis and position, and the outermost planar faces (`face.top` is the face with the
   highest Z, `face.+X` the one furthest along +X, and so on) with their area and centroid.
2. `geometry_query` to find anything else: `{"target": {"query": {"kind": "plane", "normal":
"+Z"}}}` lists every upward face with its centroid, so you can pick the one the user means.
   `{"target": {"query": ">Z[-2]"}}` does the same in CadQuery's selector syntax. Its results
   name faces by id (`f12`), even a face that also has a name such as `face.top`.
   When the user names a material loosely ("a stainless with a yield over 500 MPa", "something
   lighter than steel"), `material_search {"family": "Stainless steel", "yield": ">= 500 MPa"}`
   gives the library ids that fit; pick one and say which.
3. `study_apply` with the whole setup in one call. Name the faces you will reuse first
   (`selection.name`), then target the name. The reply says in place words where every target
   landed ("the top of the -Y wall"): before running, check those words against where the user
   said the load and supports go. A load on the wrong face still runs and can pass by a wide
   margin.
4. `study_check` with `expect`: the user's facts, typed from their words before you read the
   setup back (each load's kind, value with unit, direction and faces; the held faces; material;
   target). Leave out what they did not say. Every mismatch is an error naming what was asked
   and what is set, usually with the one command that fixes it; fix them, check again. Read the
   setup in words it returns against the request too.
5. `study_run`. Read the verdict line, then every quality check that is not `pass`.
6. Report: verdict, the key numbers with units, the quality status and what any warning means.
   Optionally `results_render` and `report_export`.

## Targets (selectors)

- A name: `"hole1"`, `"face.top"`, `"f12"`, a named set `"holes.mount"`, every member
  `"holes.mount[*]"`, one member `"holes.mount[0]"`.
- A recognised group: a bolt circle or row of holes (`"bolts1"`, one hole `"bolts1[0]"`, `"row1"`)
  or a pocket (`"pocket2"`). `geometry_query` with no target lists them with their words ("the 8
  bolt holes around the large bore").
- Face ids: `{"faces": ["f12", "f13"]}`.
- A query: `{"query": {"kind": "hole", "diameter": "8 mm ± 0.5 mm", "normal": "+Z", "largest": 2}}`.
  `normal` on holes and bosses means the axis direction. `near: [x, y, z]` with `count: 1` gives
  the single closest match. Tolerances: `"6.5 mm ± 0.5 mm"`, comparisons `"< 10 mm"`.

- A CadQuery-style selector string as the query: `{"query": ">Z[-2]"}`,
  `{"query": "%CYLINDER and |Z"}`. Every term looks at the whole part; `and`, `or`, `not` and
  parentheses combine them.
  - `>Z` / `<Z`: the faces whose centre is furthest along +Z / -Z (any surface type).
  - `>Z[n]` / `<Z[n]`: the n-th level of planar faces normal to Z, counted from the bottom for `>`
    and from the top for `<` (CadQuery's order); `>Z[-2]` is the second level from the top.
  - `+Z` / `-Z`: planar faces whose outward normal points that way.
  - `|Z` / `#Z`: planar faces whose normal is parallel / perpendicular to Z; on cylinders and cones
    the axis is tested, so `%CYLINDER and |Z` is every round face along Z (whole holes come back
    by name, `hole1`).
  - `%PLANE`, `%CYLINDER`, `%CONE`, `%SPHERE`, `%TORUS`, `%BSPLINE`, `%OTHER`.
  - Refused, with the equivalent in the error: `>>Z`/`<<Z`, vector and diagonal directions
    (`>(1,0,1)`, `|XY`), CadQuery's named views (`top` means `>Y` there), edge types (`%CIRCLE`),
    `exc` (write `A and not B`), and `not A and B` without parentheses.

`face.top` is the topmost planar face of the whole part, which is not always the face a person
calls "the top" (on a hook it is the top of the back plate, not the arm). When in doubt, query by
normal and pick by centroid.

## Units

Every value carries a unit; a bare number is refused. Forces `"500 N"`, `"1.2 kN"`, `"50 lbf"`.
A mass is accepted where a force is: `"5 kg"` means its weight under standard gravity (49.0 N).
Pressure `"2 MPa"`, `"50 psi"`. Lengths `"0.5 mm"`, `"0.02 in"`. Moduli `"69 GPa"`. Density
`"2.7 g/cm^3"`. Gravity `"9.81 m/s^2"`. Coordinates in `near`, `point` and probes are plain mm.

## Supports

- `fixed`: no movement at all. Right for bolted or bonded faces in a first check.
- `pinned`: a hole that may only rotate about its axis (a pin, or a bolt with clearance).
- `sliding`: no movement normal to a face (symmetry planes, a part resting on a surface).

A rigid `fixed` support concentrates stress at its edge that a real bolt would not: Loadpath
flags it as a singularity and leaves it out of the peak. That is expected; say so in the answer.

## Loads

- `force`: a total force spread over the target faces, e.g. a weight resting on a face.
- `pressure`: normal to the faces, positive into the part (fluid, a clamp spread over a face).
- `bearing`: a bolt or pin in a hole that pulls or pushes the part. Only the side of the hole
  facing the load carries it, as with a real pin. Use it whenever a load comes through a bolt or
  pin, not `force` on the hole, which pulls on the whole bore.
- `remote`: a force applied at a `point` off the part (a lever arm, a bracket holding a load at
  a distance), carried to the target faces with its moment.
- `gravity`: the part's own weight; no target.

Every change after a run makes its results stale; the `study_apply` reply says so. If you try a
variant and then change the setup back, run again before you report the numbers.

## Reading the result

- The first line is the verdict: PASS, FAIL, REFUSED, or no pass/fail when no criteria are set.
  Set criteria with `study.set` (`targetSafetyFactor`, `maxDisplacement`) so the verdict answers
  the user's question.
- Quality badge: green (all checks pass), amber (something to mention), red (do not trust).
- Singularity: a stress that keeps rising as the mesh is refined, at a sharp inside corner or the
  edge of a support or load. Its value is meaningless (it depends on the mesh and the real corner
  radius), so it is left out of the peak and safety factor. Advise a fillet on a sharp corner, or a
  pinned support for a bolt edge. Never quote the singular value as the part's stress.
- Equilibrium: reactions must balance the loads within 0.1%; a failure means the result is wrong.
- Never give a number without its quality status: "minimum safety factor 5.7 (quality amber: two
  support-edge singularities excluded)".
- 3D-printed materials (`pla`, `abs`, `petg`, `nylon-pa12`) use in-plane strength; across layers
  a print can be about half as strong. Say that the result is optimistic for printed parts.

## Frequency and buckling studies

- Frequency (`study.set {analysis: {type: "modal", modes: 6}}`): natural frequencies and mode
  shapes, supports only (loads are ignored; a free part is fine, its rigid modes are skipped).
  There is no safety factor: set `minFrequency` or `avoid` bands to get a pass or fail. Check
  `massParticipation`: below 90 % along a direction the part is shaken in, ask for more modes.
- Buckling (`study.set {analysis: {type: "buckling"}}`): load factors on the study's loads. Below 1
  it buckles under them; set `minLoadFactor` to judge. The factor is for a perfect part with no
  knockdown, so real parts buckle earlier: say so. Negative factors need the load reversed.
- Both report their numbers in `results.summary` only; there are no stress fields to probe.

## Heat studies

- Heat goes in and out through `thermal.add`: `temperature` (a face held at a temperature),
  `convection` (a `coefficient` and an `ambient`; free convection in air is about 2 to 25
  W/(m²·K), forced 25 to 250), `heatFlux`, `heatPower` (on faces, or in the whole part with no
  target) and `radiation` (`emissivity`, `ambient`). Never invent a film coefficient: ask, or
  state it as an assumption. The material needs a conductivity (library metals have one cited).
- Thermal (`{analysis: {type: "thermal"}}`): the steady temperatures. Set `maxTemperature` to
  judge the hottest point. A part with heat in but nothing held at a temperature or cooled has no
  steady state: study.check refuses it (`NoHeatPath`). Its quality block judges heat in against
  heat out (`heatBalance`) and the hottest point on a refined mesh (`convergence`);
  `boundaries` says where the heat goes.
- Transient thermal (`{type: "transientThermal", duration: "10 min", initialTemperature:
"20 °C"}`): temperatures over time; heat loads may follow a `profile`. The summary gives the
  history, `firstExceeds` (when the limit is first passed) and `settled` (where it heads); its
  checks are the energy balance and `timeStep` (the run again with halved steps). It needs a
  specific heat.
- Thermal stress (`{type: "thermalStress", referenceTemperature: "20 °C"}`): a static study loaded
  by the steady temperatures, solved on the same mesh (supports and loads as static, plus thermal
  loads). For one uniform temperature, a static study takes `load.add {kind: "temperature",
value: "120 °C"}` instead. Both need an expansion coefficient.
- Results: `results_render {field: "temperature"}` or `"heatFlux"`; say the assumptions the summary
  notes (constant properties, no contact conductance between bodies).

## Looking inside: sections

A section cuts the part open and colours the cut face from inside the wall. The side the normal
points to is removed. The same section works in `results_render {clip}`, `results_list
{section}` (one row per point on the cut face) and, with the app open, its view's `clip`:

- `{"normal": "+Z", "at": 10}`: square to z, at z = 10 mm.
- `{"through": "weakest", "normal": "+Y"}`: through the verdict's weakest spot. Start here when
  asked where or why the part is weak.
- `{"through": [20, 5, 3], "normal": [1, 0, 1]}`: any plane, through a point.
- `{"through": "face.top"}`: in a flat face's own plane (a curved face needs a normal).

Read a value on the cut face with `results_probe {"at": [x, y, z]}`; it matches the list there.

## Worked example 1: a bracket by hand (scenario 1)

User: "Aluminium 6061 bracket, bolted through the two base holes, 500 N down on the tab. Target a
safety factor of 2."

```json
geometry_import {"path": "l-bracket.step"}
// reply: hole1 and hole3 (diameter 6.5 mm, axis Z) in the base; hole2 (8 mm, axis Y) in the
// upright; face.top is the top of the upright (300 mm² at z = 30): the tab.
study_apply {"commands": [
  {"cmd": "selection.name", "name": "holes.mount", "target": {"query": {"kind": "hole", "normal": "+Z"}}},
  {"cmd": "material.assign", "material": "al-6061-t6"},
  {"cmd": "support.add", "kind": "fixed", "target": "holes.mount[*]", "name": "Bolt holes"},
  {"cmd": "load.add", "kind": "force", "target": "face.top", "value": "500 N", "direction": "-Z", "name": "Tab load"},
  {"cmd": "study.set", "targetSafetyFactor": 2, "name": "Bracket static"}
]}
// reply: set holes.mount = hole1, hole3; support-1 on hole1, hole3; load-1 on face.top; Check: no problems.
study_check {"expect": {
  "loads": [{"kind": "force", "value": "500 N", "direction": "-Z", "on": "face.top"}],
  "held": [{"on": "hole1"}, {"on": "hole3"}], "material": "al-6061-t6", "targetSafetyFactor": 2
}}
// reply: Check: no problems. The setup models: "Held fixed at the left hole in the base (hole1)
// and the right hole in the base (hole3)", "Loaded by a 500 N force along −Z (down) on the top
// of the wall", ... Had the load gone on hole1, LoadPlaceMismatch would say so and give the fix.
study_run {}
```

The 500 N presses on the tab's top face, so it is a `force` there. Had it come through the bolt in
the upright's hole, it would be `{"cmd": "load.add", "kind": "bearing", "target": "hole2", "value": "500 N", "direction": "-Z"}`.

Answer shape: "It holds: minimum safety factor 5.7 against your target of 2 (quality amber).
Peak trusted stress 49 MPa where the upright meets the base; deflection 0.09 mm. The stress at the
edges of the bolt holes was left out as a singularity of the rigid support; with real bolts it
is lower." Use the numbers and regions of your own run. Then offer `report_export`.

Follow-up: "What if it's printed in PLA?" Change only the material and run again; the old results
are stale until then. The new verdict carries the printed-plastic note: pass it on.

```json
study_apply {"commands": [{"cmd": "material.assign", "material": "pla"}]}
study_run {}
```

## Worked example 2: make it lighter with SolidCraft (scenario 2)

User: "Make this bracket as light as possible with a safety factor of at least 2 and deflection
under 0.5 mm." Loadpath does not change geometry; SolidCraft does (its own MCP server).

1. Set up and run the study once as in example 1, with
   `{"cmd": "study.set", "targetSafetyFactor": 2, "maxDisplacement": "0.5 mm"}` and the goal
   `{"cmd": "study.goal", "goal": {"minimise": "mass"}}` in the same `study_apply`.
2. Loop: in SolidCraft change a parameter (thickness, fillet radius) and export STEP over the
   same file; then `study_run {"reimport": true}`. Supports and loads re-match to the new faces
   (an AMBIGUOUS or LOST target stops the run with its fix). Each run of a new version is a
   candidate; the reply's line says where it stands ("Candidate 6: 212 g, safety factor 2.04
   (target ≥ 2). New best, 9% lighter than candidate 4."). Only a trusted candidate that keeps
   every target can be best; a lighter one that cannot count says why.
3. Stop when lighter versions stop counting. `study_snapshot` lists every candidate and names the
   best's file version and run time: Loadpath never rewrites the CAD, so go back to that version
   in SolidCraft. Recommend it with its quality status.

For a pure load or criteria sweep without geometry changes, `study_sweep` does the loop in one
call. It and `item.update` take the item's id (`load-1`), not the name you gave it;
`study_snapshot` shows each id beside its name: `{"parameter": {"item": "load-1", "field": "value"}, "values": ["250 N", "500 N", "750 N"]}`.

## Worked example 3: a printed hook described in words (scenario 3)

User: "It holds a 5 kg bag, printed in PLA."

```json
geometry_import {"path": "hook.step"}
// reply: hole1 and hole2 (4.5 mm, axis Y): screw holes in the back plate. face.-Y (y = 0) is the
// back that sits against the wall. face.top is the top of the back plate: NOT where the bag hangs.
geometry_query {"target": {"query": {"kind": "plane", "normal": "+Z"}}}
// reply lists the upward faces: the arm top is the large one at z = 6 (720 mm²).
study_apply {"commands": [
  {"cmd": "selection.name", "name": "holes.screws", "target": {"query": {"kind": "hole"}}},
  {"cmd": "selection.name", "name": "arm.top", "target": {"query": {"kind": "plane", "normal": "+Z", "near": [15, 20, 6], "count": 1}}},
  {"cmd": "material.assign", "material": "pla"},
  {"cmd": "support.add", "kind": "fixed", "target": "holes.screws[*]", "name": "Screws"},
  {"cmd": "support.add", "kind": "sliding", "target": "face.-Y", "name": "Wall"},
  {"cmd": "load.add", "kind": "force", "target": "arm.top", "value": "5 kg", "direction": "-Z", "name": "Bag"},
  {"cmd": "study.set", "targetSafetyFactor": 2}
]}
study_run {}
```

Answer shape: pass or fail with the safety factor and quality, plus: "PLA is printed in layers and
is weaker across them, so this result is optimistic; print with the arm along the bed, or keep a
larger margin." If the user gave no target safety factor, say which one you assumed.

## Errors

Every error has a code, a message and a `Fix:` line. Do what the fix says; it names the field and
shows a valid example. `study_apply` is all-or-nothing: after a failure the study is unchanged,
so correct the failing command and send the whole list again.

A reply that starts with `still running:` is not a failure: the job keeps going. Call
`results_summary` (for a run) or the same `study_sweep` with the same arguments again to wait for
it; a long sweep can answer `still running:` several times. Never start it twice.
