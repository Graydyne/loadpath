import { describe, expect, it } from "vitest"
import {
  autoDeformationScale,
  bandT,
  colormapTable,
  legendFormat,
  legendRange,
  legendTicks,
  normalise,
  sampleColormap,
  unit,
} from "../src/colormap"

describe("colormap", () => {
  it("rainbow runs blue → red like SolidWorks", () => {
    expect(sampleColormap("rainbow", unit(0))).toEqual([0, 0, 1])
    expect(sampleColormap("rainbow", unit(1))).toEqual([1, 0, 0])
  })

  it("turbo stays inside [0, 1] and is blue near the bottom", () => {
    for (let i = 0; i <= 20; i++)
      for (const c of sampleColormap("turbo", unit(i / 20))) expect(c >= 0 && c <= 1).toBe(true)
    const [r, , b] = sampleColormap("turbo", unit(0.1))
    expect(b).toBeGreaterThan(r)
  })

  it("bands quantise to band centres", () => {
    expect(bandT(unit(0), 10)).toBeCloseTo(0.05)
    expect(bandT(unit(1), 10)).toBeCloseTo(0.95)
    expect(bandT(unit(0.51), 10)).toBeCloseTo(0.55)
  })

  it("builds an RGBA table", () => {
    const t = colormapTable("rainbow", 16)
    expect(t.length).toBe(64)
    expect(t[3]).toBe(255)
  })

  it("never produces a zero-width legend range", () => {
    const r = legendRange(5, 5)
    expect(r.max).toBeGreaterThan(r.min)
    expect(normalise(5, r)).toBeCloseTo(0.5)
  })

  it("ticks run max → min with both ends", () => {
    expect(legendTicks({ min: 0, max: 100 }, 5)).toEqual([100, 75, 50, 25, 0])
  })

  // A 0–4 safety-factor scale once read "4.000 … 0.400": a tick needs only enough decimals to be
  // told from its neighbours.
  it("gives ticks the fewest decimals that keep them distinct", () => {
    const sf = legendFormat({ min: 0, max: 4 })
    expect(legendTicks({ min: 0, max: 4 }).map(sf)).toEqual([
      "4.0",
      "3.6",
      "3.2",
      "2.8",
      "2.4",
      "2.0",
      "1.6",
      "1.2",
      "0.8",
      "0.4",
      "0.0",
    ])
    expect(legendTicks({ min: 0, max: 200 }).map(legendFormat({ min: 0, max: 200 }))[1]).toBe("180")
  })

  it("auto deformation scale draws the peak at 8% of the model diagonal", () => {
    expect(autoDeformationScale(0.1, 100)).toBe(80)
    expect(autoDeformationScale(0, 100)).toBe(1)
  })
})

// The app legend once printed 50.98 at the top and 0.007697 at the bottom: each tick had its own
// precision. One format for the whole scale, shared by the app and the PNG renderer.
describe("legendFormat", () => {
  it("gives every tick the same decimals, chosen from the largest", () => {
    const range = { min: 0.0077, max: 50.98 }
    const format = legendFormat(range)
    expect(legendTicks(range).map(format)).toEqual([
      "50.98",
      "45.88",
      "40.79",
      "35.69",
      "30.59",
      "25.49",
      "20.40",
      "15.30",
      "10.20",
      "5.10",
      "0.01",
    ])
  })
  it("uses fewer decimals for larger values and groups thousands", () => {
    expect(legendFormat({ min: 0, max: 1234 })(1234)).toBe("1,234")
  })
})

// A 0.001 MPa span at 100 MPa printed "100.0" eleven times, and a 0…2.5e6 scale mixed "2.500e6"
// with "750,000". The format is chosen from the range: every label distinct, one notation.
const labels = (min: number, max: number) => {
  const r = legendRange(min, max)
  return legendTicks(r).map(legendFormat(r))
}
const distinct = (xs: string[]) => new Set(xs).size === xs.length
const decimals = (s: string) => (s.split("e")[0] ?? "").split(".")[1]?.length ?? 0

describe("legendFormat edge ranges", () => {
  it("tells every tick apart on a tiny range far from zero", () => {
    const xs = labels(100, 100.001)
    expect(distinct(xs)).toBe(true)
    expect(xs[0]).toBe("100.0010")
    expect(xs.at(-1)).toBe("100.0000")
  })
  it("tells every tick apart on a tiny range near zero", () => {
    expect(labels(0, 0.001)).toEqual([
      "0.0010",
      "0.0009",
      "0.0008",
      "0.0007",
      "0.0006",
      "0.0005",
      "0.0004",
      "0.0003",
      "0.0002",
      "0.0001",
      "0.0000",
    ])
  })
  // The gallery's design rules: "5.000e-4" on a legend read as a different kind of number from
  // the verdict's plain decimals. Every scale is plain digits, as formatNumber writes.
  it("writes a scale below 1e-3 in plain decimals, never exponent form", () => {
    const xs = labels(0, 0.0005)
    expect(xs.slice(0, 2)).toEqual(["0.00050", "0.00045"])
    expect(xs.some((s) => /e[−-]?\d/.test(s))).toBe(false)
  })
  it("writes a huge range in plain grouped digits", () => {
    expect(labels(0, 1e5).slice(0, 3)).toEqual(["100,000", "90,000", "80,000"])
  })
  it("writes a scale above 1e6 in grouped digits, never exponent form", () => {
    const xs = labels(0, 2.5e6)
    expect(xs[0]).toBe("2,500,000")
    expect(xs[7]).toBe("750,000")
    expect(xs.some((s) => /e\d/.test(s))).toBe(false)
  })
  it("tells ticks apart on a tiny span above 1e6", () => {
    expect(distinct(labels(1e6, 1e6 + 10))).toBe(true)
  })
  it("keeps one decimal count across negative and symmetric ranges, with no −0", () => {
    const xs = labels(-50, 50)
    expect(xs[0]).toBe("50")
    expect(xs[5]).toBe("0")
    expect(xs.at(-1)).toBe("−50")
    expect(new Set(xs.map(decimals)).size).toBe(1)
    expect(labels(-80, -20).at(-1)).toBe("−80")
  })
  it("draws a zero field on a 0…1 scale, not a negative one", () => {
    const xs = labels(0, 0)
    expect(xs[0]).toBe("1.0")
    expect(xs.at(-1)).toBe("0.0")
  })
  it("pads a constant non-zero field and still tells ticks apart", () => {
    expect(distinct(labels(5, 5))).toBe(true)
  })
})
