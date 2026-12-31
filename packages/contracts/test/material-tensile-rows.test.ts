import { describe, expect, it } from "vitest"
import { MATERIAL_IDS, MATERIAL_SOURCES, materialLibrary } from "../src/index"

/*
 * A material's yield, ultimate and elongation belong to one product, so they come from one row of
 * the source's table. The Copper Development Association's pages list several sizes and forms per
 * temper, and hard C11000 rod once took its strengths from the 2 in. row and its elongation from
 * the 1 in. row. The rows below were typed from the pages again, apart from the library.
 */

/** [row, tensile strength ksi, yield strength ksi, elongation %], read on 2026-12-31. */
const CDA_ROWS: Readonly<Record<string, readonly [string, number, number, number]>> = {
  "copper-c11000-h04": ["rod, hard H04, 2 in.", 45, 40, 20],
  "brass-c26000-h04": ["flat products, hard H04, 0.04 in.", 76, 63, 8],
  "brass-c36000-h02": ["rod, half hard H02, under 0.50 in.", 57, 25, 7],
  "copper-c17200-tf00": ["flat products, TF00 (precipitation hardened), 0.188 in.", 175, 155, 6],
  "bronze-c93200": ["as continuous cast M07, minimum for the standard", 35, 20, 10],
  "bronze-c95400": ["as sand cast M01, minimum for the standard", 75, 30, 12],
  "bronze-c51000-h04": ["flat products, hard H04, 0.04 in.", 84, 80, 7],
  "bronze-c63000-hr50": ["rod, drawn and stress relieved HR50, 1 in.", 118, 75, 15],
  "bronze-c65500-h04": ["rod, hard H04, 1 in.", 92, 55, 22],
}

const MPA_PER_KSI = 6.894757

describe("copper alloy strengths", () => {
  const ids = MATERIAL_IDS.filter(
    (id) => materialLibrary[id].citations.ultimate.source === MATERIAL_SOURCES["copper-org"],
  )

  it("covers every material whose strengths cite the copper pages", () => {
    expect([...ids].toSorted()).toEqual(Object.keys(CDA_ROWS).toSorted())
  })

  it.each(ids)("%s takes yield, ultimate and elongation from one row of the page", (id) => {
    const m = materialLibrary[id]
    const [row, ultimate, yieldAt, elongation] = CDA_ROWS[id] ?? ["", 0, 0, 0]
    for (const property of ["yield", "ultimate", "elongation"] as const)
      expect(m.citations[property].at, property).toContain(`Mechanical Properties, ${row}`)
    expect((m.ultimate ?? 0) / MPA_PER_KSI).toBeCloseTo(ultimate, 3)
    expect((m.yield ?? 0) / MPA_PER_KSI).toBeCloseTo(yieldAt, 3)
    expect((m.elongation?.value ?? 0) * 100).toBeCloseTo(elongation, 9)
  })
})

/** ASTM A 536 "Tensile Requirements", p. 12-4: [minimum tensile, minimum yield psi, elongation %]. */
const A536_ROWS = {
  "cast-iron-ductile-65-45-12": ["65/45/12", 65_000, 45_000, 12],
  "cast-iron-ductile-80-55-06": ["80/55/06", 80_000, 55_000, 6],
} as const

describe("ductile iron strengths", () => {
  it.each(["cast-iron-ductile-65-45-12", "cast-iron-ductile-80-55-06"] as const)(
    "%s cites the table of ASTM A536 minimums, not the figure of typical ranges",
    (id) => {
      const m = materialLibrary[id]
      const [grade, ultimate, yieldAt, elongation] = A536_ROWS[id]
      for (const property of ["yield", "ultimate", "elongation"] as const) {
        expect(m.citations[property].at, property).toContain("p. 12-4")
        expect(m.citations[property].at, property).toContain(`grade ${grade}`)
      }
      expect([m.yieldBasis, m.ultimateBasis]).toEqual(["minimum", "minimum"])
      expect((m.ultimate / MPA_PER_KSI) * 1000).toBeCloseTo(ultimate, 0)
      expect(((m.yield ?? 0) / MPA_PER_KSI) * 1000).toBeCloseTo(yieldAt, 0)
      expect((m.elongation?.value ?? 0) * 100).toBeCloseTo(elongation, 9)
    },
  )
})
