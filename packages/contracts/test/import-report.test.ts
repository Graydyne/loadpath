import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  type ImportReport,
  ImportReportSchema,
  PLAUSIBLE_PART_DIAGONAL,
  importReportLines,
  partSizeFinding,
} from "../src"

/*
 * What the import report says beyond defects: a part whose size suggests a units mistake, and
 * bodies that touched and were joined.
 */

const clean: ImportReport = Schema.decodeUnknownSync(ImportReportSchema)({
  closed: true,
  repairs: [],
  issues: [],
  counts: {},
  limits: { tinyEdge: 0.01, sliverWidth: 0.01, gap: 0.004 },
  joined: [],
})

describe("a part of implausible size (spec 51 G1)", () => {
  it("offers millimetres for a part read 1000 times too large from a file that says metres", () => {
    const found = partSizeFinding(180_000, "m")
    expect(found?.message).toBe(
      "The part is 180 m across, and the file says its lengths are in metres. If it is a 180 mm part, re-import it with lengths read as millimetres.",
    )
    expect(found?.readAs).toEqual(["mm"])
  })

  it("offers every unit one slip away for a tiny part in mm, and no single fix", () => {
    const found = partSizeFinding(0.5, "mm")
    expect(found?.readAs).toEqual(["cm", "m", "in"])
    expect(found?.message).toContain(
      "If its lengths are really in centimetres, metres or inches, re-import it reading them so.",
    )
  })

  it("says the file names no unit when it does not", () => {
    expect(partSizeFinding(0.12, null)?.message).toContain(
      "the file does not name its length unit, so it was read in millimetres",
    )
  })

  it("offers no reading for a file in a unit Loadpath does not read", () => {
    expect(partSizeFinding(50_000, "other")?.readAs).toEqual([])
  })

  it("asks to check the unit when no reading fits (a 32 m beam drawn in mm)", () => {
    const found = partSizeFinding(32_000, "mm")
    expect(found?.readAs).toEqual([])
    expect(found?.message).toContain("Check the unit the part was exported in.")
  })

  it("is said in the import report", () => {
    expect(importReportLines(clean, 186_600, "mm").join(" ")).toMatch(/187 m across/)
  })

  it("is not said at or inside the band, 1 mm to 20 m", () => {
    expect(PLAUSIBLE_PART_DIAGONAL).toEqual({ min: 1, max: 20_000 })
    for (const d of [PLAUSIBLE_PART_DIAGONAL.min, 120, PLAUSIBLE_PART_DIAGONAL.max]) {
      expect(partSizeFinding(d, "mm")).toBeNull()
      expect(importReportLines(clean, d, "mm")).toEqual(["The part is a closed solid."])
    }
  })
})

describe("bodies joined on import", () => {
  it("are said plainly, one sentence per solid they became", () => {
    const report = Schema.decodeUnknownSync(ImportReportSchema)({
      ...clean,
      joined: [["b1", "b2"]],
    })
    expect(importReportLines(report, 50, "mm")).toContain(
      "2 bodies touched and were joined into one solid; they act as bonded.",
    )
  })

  it("are never fewer than two in a group", () => {
    expect(() =>
      Schema.decodeUnknownSync(ImportReportSchema)({ ...clean, joined: [["b1"]] }),
    ).toThrow()
  })
})
