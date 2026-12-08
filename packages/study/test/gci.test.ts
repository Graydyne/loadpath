import { MeshStudyQuantitySchema } from "@loadpath/contracts"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { type Three, celik, meshStudyOf, safetyFactorStudyOf } from "../src/gci"

/** φ = φ₀ + C hᵖ on three meshes, finest first. */
const synthetic = (p: number, h: Three, phi0 = 100, c = 3): Three => [
  phi0 + c * h[0] ** p,
  phi0 + c * h[1] ** p,
  phi0 + c * h[2] ** p,
]

/** A peak stress study that must give no band: its interval and GCI are null. */
const noBand = (values: Three, h: Three = [1, 1.5, 2.25]) => {
  const q = meshStudyOf({ quantity: "vonMises", values, h })
  expect(q.interval).toBeNull()
  expect(q.gci).toBeNull()
  return q
}

/** Celik et al. 2008, Table 1: 2D grids, so h = (1 / N)^(1/2). */
const h2d = (n: Three): Three => [n[0] ** -0.5, n[1] ** -0.5, n[2] ** -0.5]

const round = (v: number | null | undefined, digits: number): number | null =>
  v === null || v === undefined ? null : Number(v.toFixed(digits))

describe("Celik et al. 2008, Table 1", () => {
  it("reproduces the reattachment length (monotonic convergence)", () => {
    const r = celik([6.063, 5.972, 5.863], h2d([18000, 8000, 4500]))
    expect(round(r?.r21, 3)).toBe(1.5)
    expect(round(r?.r32, 3)).toBe(1.333)
    expect(round(r?.order, 2)).toBe(1.53)
    expect(round(r?.extrapolated, 4)).toBe(6.1685)
    expect(round((r?.approximateError ?? 0) * 100, 1)).toBe(1.5)
    expect(round((r?.extrapolatedError ?? 0) * 100, 1)).toBe(1.7)
    expect(round((r?.gci ?? 0) * 100, 1)).toBe(2.2)
  })

  it("reproduces the axial velocity with p < 1", () => {
    const r = celik([10.788, 10.725, 10.605], h2d([18000, 4500, 980]))
    expect(round(r?.r21, 3)).toBe(2)
    expect(round(r?.r32, 3)).toBe(2.143)
    expect(round(r?.order, 2)).toBe(0.75)
    expect(round(r?.extrapolated, 4)).toBe(10.8801)
    expect(round((r?.approximateError ?? 0) * 100, 1)).toBe(0.6)
    // Printed as 0.9%: (10.8801 − 10.788) / 10.8801 is 0.846%, which the table rounds twice
    // (0.846 → 0.85 → 0.9). Its own printed φ_ext and φ₁ give 0.85%.
    expect(round((r?.extrapolatedError ?? 0) * 100, 2)).toBe(0.85)
    expect(round((r?.gci ?? 0) * 100, 1)).toBe(1.1)
  })

  it("reproduces the axial velocity with oscillatory convergence", () => {
    const r = celik([6.0042, 5.9624, 6.0909], h2d([18000, 4500, 980]))
    expect(r?.sign).toBe(-1)
    expect(round(r?.order, 2)).toBe(1.51)
    expect(round(r?.extrapolated, 4)).toBe(6.0269)
    expect(round((r?.approximateError ?? 0) * 100, 1)).toBe(0.7)
    expect(round((r?.extrapolatedError ?? 0) * 100, 1)).toBe(0.4)
    expect(round((r?.gci ?? 0) * 100, 1)).toBe(0.5)
  })

  it("judges the table's columns by Loadpath's rules", () => {
    // p = 0.75 is below half the formal order of 2; the oscillating column gets no band.
    expect(
      meshStudyOf({
        quantity: "vonMises",
        values: [10.788, 10.725, 10.605],
        h: h2d([18000, 4500, 980]),
      }).status,
    ).toBe("notAsymptotic")
    expect(
      meshStudyOf({
        quantity: "vonMises",
        values: [6.0042, 5.9624, 6.0909],
        h: h2d([18000, 4500, 980]),
      }).status,
    ).toBe("oscillating")
  })
})

describe("meshStudyOf", () => {
  const unequal: Three = [1, 1.47, 2.31]

  it.each([1, 2, 3])("recovers order %d and the exact value with unequal ratios", (p) => {
    const values = synthetic(p, unequal)
    expect(celik(values, unequal)?.order).toBeCloseTo(p, 6)
    expect(celik(values, unequal)?.extrapolated).toBeCloseTo(100, 6)
  })

  it("gives a band whose interval holds the exact value, with min(p, 2) in the GCI", () => {
    const values = synthetic(2, unequal)
    const q = meshStudyOf({ quantity: "vonMises", values, h: unequal })
    expect(q.status).toBe("band")
    if (q.status !== "band") return
    expect(q.order).toBeCloseTo(2, 6)
    expect(q.extrapolated).toBeCloseTo(100, 6)
    expect(q.interval[0]).toBeLessThanOrEqual(100)
    expect(q.interval[1]).toBeGreaterThanOrEqual(values[0])
    expect(q.message).toMatch(
      /^Peak stress 103 MPa, within .* from the mesh \(GCI .*, order 2\)\.$/,
    )
  })

  it("uses the formal order 2, not a higher observed one, in the GCI", () => {
    const values = synthetic(2.8, unequal)
    const q = meshStudyOf({ quantity: "vonMises", values, h: unequal })
    if (q.status !== "band") throw new Error(`expected a band, got ${q.status}`)
    expect(q.order).toBeCloseTo(2.8, 6)
    const r21 = unequal[1] / unequal[0]
    const ea = Math.abs((values[0] - values[1]) / values[0])
    expect(q.gci).toBeCloseTo((1.25 * ea) / (r21 ** 2 - 1), 12)
    expect(q.gci).toBeGreaterThan(celik(values, unequal)?.gci ?? Infinity)
  })

  it("refuses a band when the value oscillates, naming the three values", () => {
    const q = noBand([52.4, 53, 51.2])
    expect(q.status).toBe("oscillating")
    expect(q.message).toBe(
      "The peak stress went up then down across the three meshes (51.2, 53, 52.4 MPa). Its change is not steady, so no error band can be given. The spread is 3%.",
    )
  })

  it("refuses a band when the change grows as the mesh gets finer", () => {
    const q = noBand([172, 141, 118])
    expect(q.status).toBe("diverging")
    expect(q.message).toBe(
      "The peak stress keeps rising as the mesh gets finer (118, 141, 172 MPa): it has no mesh-independent value here.",
    )
  })

  it("refuses a band when the order is too slow or too fast", () => {
    const h: Three = [1, 1.5, 2.25]
    const slow = noBand(synthetic(0.4, h), h)
    expect(slow.status).toBe("notAsymptotic")
    expect(slow.order).toBeCloseTo(0.4, 6)
    expect(slow.message).toMatch(/more slowly than these elements should \(order 0.4, expected 2\)/)
    const fast = noBand(synthetic(5, h, 100, 0.3), h)
    expect(fast.status).toBe("notAsymptotic")
    expect(fast.order).toBeCloseTo(5, 6)
    expect(fast.message).toMatch(/faster than these elements can converge \(order 5\)/)
  })

  it("calls changes within the noise of re-meshing mesh independent, without an order", () => {
    const q = noBand([100, 100.2, 99.9])
    expect(q.status).toBe("independent")
    expect(q.order).toBeNull()
    expect(q.message).toBe(
      "Mesh independent: the peak stress changed by 0.3% and 0.2% across three meshes (99.9, 100.2, 100 MPa), within the noise of re-meshing.",
    )
  })

  it("writes only quantities the contract decodes: no interval without a band", () => {
    const encode = Schema.encodeUnknownSync(MeshStudyQuantitySchema)
    const band = meshStudyOf({ quantity: "vonMises", values: synthetic(2, unequal), h: unequal })
    expect(() => encode(band)).not.toThrow()
    expect(() => encode({ ...noBand([172, 141, 118]), interval: [1, 2] })).toThrow()
  })

  it("gives the safety factor the peak's relative band, inverted", () => {
    const peak = meshStudyOf({ quantity: "vonMises", values: synthetic(2, unequal), h: unequal })
    const sf = safetyFactorStudyOf(peak, 276)
    if (peak.status !== "band" || sf.status !== "band") throw new Error("expected bands")
    expect(sf.values[0]).toBeCloseTo(276 / peak.values[0], 12)
    expect(sf.interval[0]).toBeCloseTo(276 / (peak.values[0] * (1 + peak.gci)), 12)
    expect(sf.interval[1]).toBeCloseTo(276 / (peak.values[0] * (1 - peak.gci)), 12)
    expect(sf.message).toMatch(/^Safety factor 2\.68, within/)
    const diverging = safetyFactorStudyOf(noBand([172, 141, 118]), 276)
    expect(diverging.message).toMatch(/^The safety factor keeps falling as the mesh gets finer/)
  })
})
