import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  type ImportReport,
  ImportReportSchema,
  PLAUSIBLE_PART_DIAGONAL,
  importReportLines,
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

describe("a part of implausible size", () => {
  it("is said when the part is under 1 mm across, with the likely cause", () => {
    const text = importReportLines(clean, 0.12).join(" ")
    expect(text).toMatch(/0\.12 mm/)
    expect(text).toMatch(/1,000× too small/)
    expect(text).toMatch(/metres/)
  })

  it("is said when the part is over 100 m across, with the likely cause", () => {
    const text = importReportLines(clean, 186_600).join(" ")
    expect(text).toMatch(/187 m\b/)
    expect(text).toMatch(/1,000× too large: was it exported in µm\?/)
  })

  it("names inches when they explain the size best", () => {
    expect(importReportLines(clean, 20 / 25.4).join(" ")).toMatch(/25\.4× too small/)
  })

  it("is not said at or inside the limits", () => {
    for (const d of [PLAUSIBLE_PART_DIAGONAL.min, 120, PLAUSIBLE_PART_DIAGONAL.max])
      expect(importReportLines(clean, d)).toEqual(["The part is a closed solid."])
  })
})

describe("bodies joined on import", () => {
  it("are said plainly, one sentence per solid they became", () => {
    const report = Schema.decodeUnknownSync(ImportReportSchema)({
      ...clean,
      joined: [["b1", "b2"]],
    })
    expect(importReportLines(report, 50)).toContain(
      "2 bodies touched and were joined into one solid; they act as bonded.",
    )
  })

  it("are never fewer than two in a group", () => {
    expect(() =>
      Schema.decodeUnknownSync(ImportReportSchema)({ ...clean, joined: [["b1"]] }),
    ).toThrow()
  })
})
