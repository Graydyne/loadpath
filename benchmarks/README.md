# Verification benchmarks

`bun run bench` solves every case in `cases/` through the product (a STEP file, commands,
`study.run`, `results.probe`), solves the shipped samples, runs CalculiX's own test decks, and
writes `report.json`, `REPORT.md` and the verification section of the root README. The tables,
sources and tolerances are in [REPORT.md](REPORT.md).

## What a case must do to pass

1. **Reference tolerance**, the check that holds on every platform: each quantity within its
   kind's tolerance of a cited reference (displacement, frequency and buckling factor 2 %, stress
   5 %, CalculiX test-deck references 3 %, the supports' total reaction 0.1 %; `TOLERANCE` in
   `src/cases.ts`). A case cannot choose its own tolerance. A reference read from a design chart
   rather than an exact solution (Peterson's stress concentration factors) says so in its
   formula (`chart: true` in `src/formulas.ts`), and its stress is held to 10 %, the accuracy of
   the chart itself.
2. **Equilibrium**: reactions balance the applied loads within 0.1 %.
3. **Frozen value**, the check within one platform: each quantity within the drift band of the
   value frozen for this platform in [frozen.json](frozen.json). A CalculiX or Gmsh upgrade that
   moves a result by 0.5 % still passes step 1, so only this step notices it. Every quantity is
   read from what CalculiX prints (six significant digits in the `.frd`), so the band is never
   tighter than one unit of the last printed digit. A check along a path freezes each point's
   value, not the worst point's, which jumps when nearly tied points swap places.

The samples (`sample-verdicts.json`) follow the same two levels: the pinned verdict within 1 % on
every platform, and the safety factor and peak stress within the drift band of their frozen
values on this one.

## Frozen values

`frozen.json` holds, per platform (`darwin-arm64`, `linux-x64`, `win32-x64`), every checked
quantity of every case and sample as last accepted, with the date and the tools that solved it
(CalculiX build and linear solver, Gmsh, OpenCASCADE), the band, and a history of every change
with its reason.

- A platform with no frozen values is held only to the reference tolerances; the report says so.
- On a platform that has frozen values, a case without them fails until someone freezes it.
- The bench never writes `frozen.json`. Freezing is a decision:

  ```sh
  bun run bench:bless axial-bar lame-cylinder --reason "Gmsh 4.14 meshes the bore differently"
  bun run bench:bless --all --reason "First frozen values on linux-x64"
  ```

  It solves the named cases (on their finest mesh) and samples, refuses if any fails its
  reference or pin (that is a bug, not a value to keep), and records the new values, the tools
  and the reason. Commit `frozen.json` with the change that moved the numbers.

The band is chosen from measurement: see `band.why` in `frozen.json` for how many runs, on what
load, and what spread they showed.

## Pending cases

A case can be written down, references and tolerances included, before the feature it needs
exists. It is listed in the report as pending with its reason and counts neither as passed nor as
failed:

```json
{
  "id": "lap-joint-friction",
  "tier": 2,
  "status": "pending",
  "title": "Lap joint held by friction",
  "summary": "Two steel plates clamped by one bolt, pulled apart until they slip.",
  "reason": "contact with friction",
  "checks": [
    {
      "id": "slip-load",
      "quantity": "Load at first slip (N)",
      "kind": "force",
      "reference": {
        "documented": {
          "published": 1.2,
          "scale": 1000,
          "text": "Slip load of the clamped joint",
          "source": "The manual it comes from, its test number and page"
        }
      }
    }
  ]
}
```

- `reason` says what the case waits on, in a few plain words.
- Each check names its `kind` (a key of `TOLERANCE`), which fixes its tolerance as for a running
  case, and a `reference`: a closed form from `src/formulas.ts` (`{ "formula", "args" }`, its
  citation is in the formula) or a published value (`documented`: the number as printed, the unit
  `scale` to mm, N and MPa, a description and the source).
- When the feature lands, set `"status": "supported"`, add `meshSizes`, a `script`, and each
  check's `at` and `field`, then freeze it with `bun run bench:bless <id> --reason "…"`.

## Known failures

A case that runs but misses its reference, for a reason that is understood, is published as a
known failure rather than hidden or given a looser tolerance. It runs on every `bun run bench`
with its numbers in the report, and counts neither as passed nor as failed while it fails the way
its case file says:

```json
{
  "id": "mh-straight-beam-twist",
  "tier": 2,
  "status": "known-failure",
  "reason": "The published twist is 6 % below Saint-Venant's; Loadpath agrees with Saint-Venant",
  "grade": "B",
  "title": "…",
  "summary": "…",
  "meshSizes": ["5 mm", "2.5 mm"],
  "script": ["…"],
  "checks": ["…"]
}
```

- Everything but `status`, `reason` and `grade` is as for a supported case.
- `reason` says why it fails, in plain words: what is wrong, and whether the fault is the mesh,
  the element, a missing feature or the reference itself.
- `grade` is how far it misses, from its worst quantity's error in multiples of that quantity's
  tolerance (`src/grade.ts`): A within 2×, B within 4×, C within 10×, D beyond or no value.
- Every run measures the grade again. If the case now passes, or its grade moves either way, it
  no longer matches its file: the report shows it in bold and a tier 1 or 3 case fails the suite.
  Update the grade and reason, or, when it passes, make it `"supported"` and freeze it.
- A known failure has no frozen values: `bun run bench:bless` refuses it.

## Peak checks

A check with `over` (a selector, as commands take it) instead of `at` reads the peak of a stress
(`principalMax`, `principalMin` or `vonMises`) over every node of those faces with one
`results.list`: for a hot spot whose exact place on the face is not known in advance, such as a
fillet.

## The report

`REPORT.md` is made from `report.json` alone and leaves out what changes between identical runs
(dates, wall-clock times, Node's version, which stay in `report.json`), so the same numbers give
the same page. `test/report-matches.test.ts` regenerates it from the committed `report.json` and
fails if it differs, drift failures included. Commit the two together.
