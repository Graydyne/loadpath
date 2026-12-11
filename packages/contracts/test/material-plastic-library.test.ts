import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  MATERIAL_IDS,
  type MaterialId,
  PLASTIC_CURVE_MAX_POINTS,
  PlasticCurveSchema,
  materialLibrary,
} from "../src/index"

/*
 * The library's stress-strain curves (PRD H10): MIL-HDBK-5J's typical room-temperature curves,
 * from the Ramberg-Osgood exponent each figure prints and the 0.2% offset yield it is drawn to,
 * converted to the true stress and true plastic strain CalculiX's *PLASTIC card reads. A material
 * the handbook gives no curve for keeps none, and a plastic study on it stays refused.
 */

/** Each curve's handbook reading: the exponent, the yield in ksi, and the figure. */
const READINGS: Readonly<Partial<Record<MaterialId, readonly [number, number, string]>>> = {
  "al-2014-t6": [23, 62, "Table 3.2.1.0(h)"],
  "al-2024-t3": [12, 46, "Figure 3.2.3.1.6(a)"],
  "al-2024-t351": [9, 47, "Figure 3.2.3.1.6(i)"],
  "al-2219-t87": [14, 55, "Figure 3.2.8.4.6(a)"],
  "al-6061-t6": [21, 40.5, "Figure 3.6.2.2.6(a)"],
  "al-7050-t7451": [10, 62, "Figure 3.7.4.2.6(a)"],
  "al-7075-t6": [50, 76.4, "Figure 3.7.6.1.6(j)"],
  "al-7075-t651": [17, 75, "Figure 3.7.6.1.6(g)"],
  "al-7475-t7651": [19, 66.5, "Figure 3.7.10.3.6(i)"],
  "al-a356-t6": [10, 32.5, "Figure 3.9.5.1.6(a)"],
  "mg-zk60a-t5": [7, 39.3, "Figure 4.2.3.2.6(a)"],
  "ti-6al-4v": [33, 131, "Figure 5.4.1.1.6(a)"],
  "ti-6al-4v-sta": [16, 153.7, "Figure 5.4.1.2.6(a)"],
  "steel-maraging-250": [26, 258, "Figure 2.5.1.1.6(a)"],
  "stainless-17-4ph-h900": [11, 185.1, "Figure 2.6.9.2.6(a)"],
  "stainless-17-4ph-h1150": [13, 125.3, "Figure 2.6.9.2.6(a)"],
  "stainless-15-5-h1025": [24, 165, "Figure 2.6.7.1.6(a)"],
  "stainless-13-8-h1000": [17, 208.3, "Figure 2.6.6.1.6(a)"],
  "nickel-718": [21, 177, "Figure 6.3.5.1.6(a)"],
  "nickel-625": [25, 66.5, "Figure 6.3.3.1.6(c)"],
  "copper-c17200-tf00": [11, 153.6, "Figure 7.3.2.1.6(a)"],
}

const KSI = 6.894757293168361

/** The readings with their ids, typed. */
const READ = MATERIAL_IDS.flatMap((id) => {
  const r = READINGS[id]
  return r === undefined ? [] : [{ id, n: r[0], tys: r[1], figure: r[2] }]
})

describe("library stress-strain curves", () => {
  it("exist for exactly the metals MIL-HDBK-5J draws a room-temperature curve for", () => {
    const withCurve = MATERIAL_IDS.filter((id) => materialLibrary[id].plastic !== undefined)
    expect(withCurve.toSorted()).toEqual(READ.map((r) => r.id).toSorted())
    // No curve, no plastic study: the refusal stays for the rest.
    expect(materialLibrary["steel-1018"].plastic).toBeUndefined()
    expect(materialLibrary["steel-4340-qt"].plastic).toBeUndefined()
  })

  it("are typical curves citing their handbook figure, with a note on the conversion", () => {
    for (const { id, figure } of READ) {
      const m = materialLibrary[id]
      expect(m.plastic?.basis, id).toBe("typical")
      expect(m.plastic?.source, id).toContain(`MIL-HDBK-5J (2003), ${figure}`)
      expect(m.plastic?.source, id).toContain("true stress")
      expect(m.plasticCitation?.at, id).toContain(figure)
      expect(m.notes.join(" "), id).toContain("not a design allowable")
    }
  })

  it("are curves the plastic model accepts", () => {
    const decode = Schema.decodeUnknownSync(PlasticCurveSchema)
    for (const { id } of READ) {
      const curve = materialLibrary[id].plastic
      if (curve === undefined) throw new Error(`${id} has no curve`)
      expect(curve.points.length, id).toBeLessThanOrEqual(PLASTIC_CURVE_MAX_POINTS)
      expect(() =>
        decode({
          points: curve.points.map((p) => ({ stress: `${p.stress} MPa`, strain: p.strain })),
          source: curve.source,
        }),
      ).not.toThrow()
    }
  })

  it("convert back to the Ramberg-Osgood relation they were made from", () => {
    for (const { id, n, tys } of READ) {
      const m = materialLibrary[id]
      const [first, ...rest] = m.plastic?.points ?? []
      // First yield is the proportional limit: 0.01% plastic strain (MIL-HDBK-5J 1.4.4.2).
      if (first === undefined) throw new Error(`${id} has no curve`)
      const proportional = tys * KSI * (0.0001 / 0.002) ** (1 / n)
      expect(first.strain, id).toBe(0)
      for (const p of rest) {
        // Back to engineering: e = exp(εp + σ/E) − 1, f = σ / (1 + e).
        const e = Math.exp(p.strain + p.stress / m.E) - 1
        const f = p.stress / (1 + e)
        expect(e - f / m.E, id).toBeCloseTo(0.002 * (f / (tys * KSI)) ** n, 9)
      }
      expect(first.stress, id).toBeCloseTo(proportional * (1 + proportional / m.E + 0.0001), 6)
    }
  })

  it("stop where the handbook's figure stops", () => {
    const end = materialLibrary["al-2024-t3"].plastic?.points.at(-1)
    // The figure draws the curve to 0.49% plastic strain (engineering); the last point is there.
    expect(end?.strain).toBeGreaterThan(0.0048)
    expect(end?.strain).toBeLessThan(0.0049)
  })
})
