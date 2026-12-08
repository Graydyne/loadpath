import type { BucklingSummary, StaticSummary } from "@loadpath/contracts"
import { safetyFactorOf } from "@loadpath/study"
import { isValidElement } from "react"
import { describe, expect, it } from "vitest"
import { REPORT_STATES } from "../src/gallery/areas/report"
import {
  ALUMINIUM,
  PLA,
  bucklingFixture,
  criteriaOf,
  customMaterial,
  summaryFixture,
} from "../src/gallery/fixtures"
import { ENTRIES } from "../src/gallery/registry"

// A fixture's safety factor is yield / peak von Mises, as the server derives it. Fixtures once
// hard-coded both numbers, and the pairs drifted when a library yield strength changed (5.41 with
// 50.98 MPa). Every summary the gallery shows must keep the pair consistent.

type Found = {
  readonly where: string
  readonly sf: number | null
  readonly expected: number | null
}

const isStatic = (v: object): v is StaticSummary =>
  "analysis" in v && v.analysis === "static" && "peaks" in v && "limits" in v
const isBuckling = (v: object): v is BucklingSummary =>
  "analysis" in v && v.analysis === "buckling" && "preload" in v

/** Every summary reachable from `value`: through element props, arrays and plain objects. */
function summariesIn(value: unknown, where: string, out: Found[], seen = new Set<object>()) {
  if (typeof value !== "object" || value === null || seen.has(value)) return
  seen.add(value)
  if (isValidElement(value)) {
    summariesIn(value.props, where, out, seen)
    return
  }
  if (isStatic(value)) {
    const vm = value.peaks.vonMises.value
    const strength = value.limits.yield
    out.push({
      where,
      sf: value.peaks.safetyFactor.min,
      expected: strength === null || vm === null ? null : safetyFactorOf(strength, vm),
    })
  } else if (isBuckling(value)) {
    out.push({
      where: `${where} (preload)`,
      sf: value.preload.safetyFactor,
      expected: safetyFactorOf(ALUMINIUM.yield ?? Number.NaN, value.preload.vonMises.value),
    })
  }
  for (const v of Object.values(value)) summariesIn(v, where, out, seen)
}

/** The fixture's safety factor for this material and peak von Mises. */
const sfOf = (material: typeof ALUMINIUM, vonMises: number | null) =>
  summaryFixture({ criteria: criteriaOf(2), material, vonMises, displacement: 0.1 }).peaks
    .safetyFactor.min

describe("gallery fixtures' safety factor and stress", () => {
  const found: Found[] = []
  for (const e of ENTRIES) summariesIn(e.render(), e.id, found)
  for (const [state, snap] of Object.entries(REPORT_STATES)) summariesIn(snap, state, found)
  summariesIn(bucklingFixture(), "bucklingFixture", found)

  it("finds the summaries the gallery shows", () => {
    expect(found.length).toBeGreaterThan(20)
  })

  it.each(found.map((f) => [f.where, f] as const))(
    "%s: safety factor = yield / von Mises",
    (_, f) => {
      expect(f.sf).toBe(f.expected)
    },
  )

  it("derives the factor from the material, capped, and none without a yield strength", () => {
    expect(sfOf(ALUMINIUM, 54.31)).toBeCloseTo((ALUMINIUM.yield ?? 0) / 54.31, 12)
    expect(sfOf(PLA, 10)).toBeCloseTo((PLA.yield ?? 0) / 10, 12)
    expect(sfOf(customMaterial(ALUMINIUM, "Maraging steel", "1250 GPa"), 1038.6)).toBe(1000)
    expect(sfOf(customMaterial(ALUMINIUM, "No yield", null), 54.31)).toBeNull()
    expect(sfOf(ALUMINIUM, null)).toBeNull()
  })
})
