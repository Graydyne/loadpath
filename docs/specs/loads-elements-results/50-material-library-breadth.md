# 50 · Material library breadth, with provenance and licences

Refines PARITY's material library row (MT rows). Today: 31 cited materials in
`packages/contracts/src/material-rows.ts` across aluminium, steels, stainless, titanium, cast
irons, copper alloys and printed plastics, each value citing a source in `material-sources.ts`,
`Missing` where no public source gives a value, and fatigue fits for some. Effort **M**. Lane:
materials (independent of every code lane; data and one guard test).

## As built (metals round)

DECISIONS.md holds plastics back until their sources are chosen, so this round added 41 metal
rows and no plastics; the moulded and printed plastic rows below are still to do. Where the build
differs from the text below, the build is:

- Rows live in `material-rows.ts` (the first table) and `material-rows-light.ts`,
  `material-rows-steel.ts`, `material-rows-nickel-copper.ts`; types and cite helpers in
  `material-row-kit.ts`. `MATERIAL_FAMILIES` there is the picker's group order.
- The existing `aliases` field is already search-only (never displayed), so it carries trade
  names; there is no separate `aka`.
- Source kinds add `trade-association` (Copper Development Association, Ductile Iron Society) to
  the five listed in §10. Rolled Alloys' datasheets stand in for producers' datasheets for 410 and
  2205, which MIL-HDBK-5J does not cover.
- Dropped for licence or source reasons: ASTM B265 and B505/B148 are not quoted directly (no
  public copy); grade 2 titanium cites MIL-HDBK-5J's CP-3 column and the bronzes cite the CDA's
  "minimum for the standard" values. No row cites MMPDS, MatWeb or ASM.
- Search in the picker is the library's own `searchMaterials`, so a person and an agent get the
  same matches, trade names included.
- Guards: `contracts/test/material-provenance.test.ts` (source kinds, forbidden hosts, trade-name
  deny list in `contracts/test/fixtures/trade-names.txt`) and the family ranges in
  `materials.test.ts`.

## 1. Goal and user story

- **Lena** designs an injection-moulded polycarbonate housing and a magnesium die-cast bracket;
  both are in the list, with a source she can click and a note that plastics creep.
- **Ravi** looks for "Inconel 718" and finds "Nickel alloy 718 (UNS N07718)": the search knows
  common trade names, the library never shows them.
- **An agent** calls `{"cmd": "material.set", "name": "Magnesium AZ31B-H24 (sheet)"}` and the
  reply carries every value with its source and basis (minimum or typical).

## 2. Legacy vs Loadpath route

Legacy: a large built-in library whose values have no visible source, mixed minimum and typical
strengths without saying which, and vendor trade names; users copy numbers from web databases
whose terms forbid it.

Loadpath: fewer materials, each value cited to a public source with where in it, the strength
basis said in words ("minimum (design allowable)" or "typical"), and nothing from a commercial
tool's library or a database whose terms forbid reuse (CLEAN-ROOM.md).

## 3. Contracts

No schema change: rows use the existing `MaterialProperties`, `Cited`, `CitedStrength`,
`Missing` and `MaterialFamily`. `MaterialFamily` gains `"Magnesium"`, `"Nickel alloy"`,
`"Moulded plastic"`. A new optional `aka: readonly string[]` on a row holds search aliases
(trade names) that are **matched but never displayed**; matched results say "matches
'Inconel 718'" only in the search hint, which is plain search behaviour, not product text.

Data scope per family (each row cites every value; `Missing` where no allowed source has it):

| Family          | Rows to add                                                                                         | Allowed sources                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Aluminium       | 2014-T6, 2219-T87, 5083-H116, A356.0-T6 casting, 6061-T4                                            | MIL-HDBK-5J ch. 3 (public release)                                                 |
| Magnesium       | AZ31B-H24 sheet, AZ91C-T6 casting, ZK60A-T5 extrusion                                               | MIL-HDBK-5J ch. 4                                                                  |
| Steel           | 1020 hot rolled, 1045 cold drawn, 4340 at 180 ksi, 300M, ASTM A572 grade 50, ASTM A500 grade B tube | MIL-HDBK-5J ch. 2; Shigley table A-20; ASTM published minimums                     |
| Stainless steel | 410 annealed, 15-5PH H1025, 2205 duplex                                                             | MIL-HDBK-5J ch. 2; ASTM A240 minimums                                              |
| Titanium        | CP grade 2                                                                                          | ASTM B265 minimums; MIL-HDBK-5J ch. 5                                              |
| Nickel alloy    | alloy 718 (UNS N07718), alloy 625 (UNS N06625)                                                      | MIL-HDBK-5J ch. 6                                                                  |
| Copper alloy    | C93200 bearing bronze, C95400 aluminium bronze                                                      | ASTM B505 and B148 minimums                                                        |
| Moulded plastic | PC, POM-H, POM-C, PA66 (dry and conditioned), PA6, PP homopolymer, HDPE, PEEK, PMMA, PBT            | producers' public datasheets (one cited per row, generic grade, values as typical) |
| Printed plastic | PA11 (SLS), PETG and PLA with print-orientation notes                                               | open-access papers (CC BY), cited                                                  |

Not added, honestly:

- **Composites and wood**: anisotropic; Loadpath's material model is isotropic linear elastic.
  A quasi-isotropic laminate "equivalent" would hide that the part fails differently. Stand-in:
  none until an orthotropic material exists (a separate spec).
- **Elastomers** (TPU, rubber): not linear at useful strains. Stand-in: elastic support (09)
  for pads.
- **Values from MMPDS** (MIL-HDBK-5's proprietary successor), MatWeb (terms forbid compiling),
  ASM handbooks (copyrighted compilations; may be used to cross-check a value, never as its
  citation), Wikipedia (CC BY-SA: share-alike would bind the library), and any commercial FEA or
  CAD tool's library (CLEAN-ROOM.md).

Trademarks: names are generic (alloy designations, UNS numbers, polymer abbreviations).
Trade names live only in `aka`.

## 4. Study file changes

None. Studies store the material by name and values; a renamed row keeps an alias for old files.

## 5. Mesher, 6. Solver deck

None.

## 7. Results, verdict and trust impact

- Plastics: the verdict notes for moulded and printed plastics: "Plastics creep under a sustained
  load: this result is for a short load at room temperature." (one sentence, in `verdict.notes`).
- Typical-basis strengths: the safety-factor line says "against a typical strength (not a design
  minimum)", as it already does for typical rows.
- Castings: "Castings vary; the minimum here is for separately cast test bars" where the source
  says so.

## 8. UI

The material picker groups by family; each row shows name and density; the detail popover lists
each value with its source short name, linking to the URL when there is one. Search matches
names and `aka`.

## 9. Verification

Data review, not FEA: every new value is checked by a second agent against the cited page
(the `at` field), and the check is recorded in the PR. Unit parsing: each value parses in
`materials.ts` and lands in a plausible band (E within ±30 % of the family's median, density
within ±20 %), a sanity test that catches ksi/MPa slips.

## 10. Tests and the guard

- `contracts/test/material-library.test.ts` (exists): extended to the new families.
- **Guard** `contracts/test/material-trademarks.test.ts`: no row `name` or displayed text contains
  a term from a deny list of trade names (`contracts/test/fixtures/trade-names.txt`: Inconel,
  Hastelloy, Monel, Delrin, Teflon, Lexan, Makrolon, Ultem, Kevlar, Zytel, Lucite, Plexiglas and
  the like); `aka` is exempt.
- **Guard** `material-sources.test.ts`: every source id is in an allow list of source kinds
  (`government`, `standard-minimum`, `producer-datasheet`, `open-access-paper`, `textbook`),
  a new `kind` field on `MaterialSource`; a source of another kind fails the test.
- Sanity-band test above.

## 11. Files touched and owned

`packages/contracts/src/material-rows.ts`, `material-sources.ts` (plus `kind`),
`material-fatigue.ts` (fits where the sources give S-N data), the material picker's search,
`contracts/test/` guards and fixtures, `ATTRIBUTION.md` (data sources section).

## 12. Dependencies and effort

None. **M** (most of the time is reading sources and the second-agent check).

## 13. Open questions

1. Moulded plastics: which producers' datasheets to cite (one generic grade per polymer)? A
   datasheet's values are facts, but some producers' terms restrict reuse of the document;
   proposed: cite values with page references, never redistribute the PDFs.
2. Temperature-dependent data (E, yield at temperature) for the thermal-stress study type: the
   study-types folder's thermal spec may need it; add the columns here or there?
