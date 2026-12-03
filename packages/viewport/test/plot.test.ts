import { inflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { renderImage } from "../src/headless"
import { ABOVE_T, plotModel, type PlotInput } from "../src/plot"
import { formatNumber } from "@loadpath/contracts"
import { decodePng } from "./headless/fixtures"

/*
 * One plot model for the app viewport, the headless PNG and the server. These pin the rules the
 * two renderers once each wrote for themselves and then disagreed on.
 */

/** A 100 × 60 mm plate in the XY plane, a grid of vertices, values from a function of x. */
function plate(f: (x: number) => number) {
  const nx = 20
  const ny = 12
  const positions: number[] = []
  const indices: number[] = []
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) positions.push((100 * i) / nx, (60 * j) / ny, 0)
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i
      indices.push(a, a + 1, a + nx + 2, a, a + nx + 2, a + nx + 1)
    }
  const p = Float32Array.from(positions)
  const values = Float32Array.from({ length: p.length / 3 }, (_, k) => f(p[k * 3] ?? 0))
  return { positions: p, indices: Uint32Array.from(indices), values }
}

const stress = plate((x) => 10 + x) // 10 … 110 MPa
const allTrusted = new Uint8Array(stress.values.length).fill(1)

const vonMises = (over: Partial<PlotInput> = {}): PlotInput =>
  ({
    field: "vonMises",
    values: stress.values,
    positions: stress.positions,
    trusted: allTrusted,
    singularities: [],
    yieldStrength: null,
    targetSafetyFactor: null,
    extremes: [{ label: "Max", at: [100, 30, 0], value: 110 }],
    deformation: null,
    ...over,
  }) as PlotInput

/** A factor-of-safety plot, `f(x)` across the plate, against a target of 2. */
const safetyPlot = (f: (x: number) => number) => {
  const plateSf = plate(f)
  const input: PlotInput = {
    field: "safetyFactor",
    values: plateSf.values,
    positions: plateSf.positions,
    trusted: new Uint8Array(plateSf.values.length).fill(1),
    singularities: [],
    yieldStrength: 276,
    targetSafetyFactor: 2,
    extremes: [{ label: "Min", at: [0, 30, 0], value: f(0) }],
    deformation: null,
  }
  return { ...plateSf, input }
}
/** Fails: 1.5 at x = 0, below the target of 2, rising to 26.5. */
const sf = safetyPlot((x) => 1.5 + x / 4)
const safety = sf.input
/** Passes: 5.5 at x = 0, well above the target, rising to 30.5. */
const passing = safetyPlot((x) => 5.5 + x / 4)

describe("plotModel", () => {
  it("draws a factor of safety below the target red, on a scale anchored to the target", () => {
    const m = plotModel(safety)
    expect(m.inverted).toBe(true)
    expect([m.range.min, m.range.max]).toEqual([0, 4])
    const min = m.callouts[0]?.vertex ?? -1
    expect(sf.values[min]).toBe(1.5)
    expect(m.t[min]).toBe(1)
    // Twice the target and up is blue, never "above scale" grey; a note says so.
    expect(Math.min(...m.t)).toBe(0)
    expect(Math.max(...m.t)).toBeLessThanOrEqual(1)
    expect(m.notes).toContainEqual({ mark: "none", text: "Above 4: shown blue" })
    expect(m.notes.map((n) => n.mark)).not.toContain("above")
    // Ticks descend like every legend: 4 at the top (blue), 0 at the bottom (red).
    expect(m.ticks[0]).toMatchObject({ t: 1, value: 4 })
    expect(m.ticks.at(-1)).toMatchObject({ t: 0, value: 0 })
    expect(m.barColour(1)).toBe(0)
    expect(m.barColour(0)).toBe(1)
    // The target is marked like the yield, halfway up.
    expect(m.target).toEqual({ value: 2, where: "inside", t: 0.5 })
    expect(m.notes).toContainEqual({ mark: "target", text: "Target 2" })
  })

  it("draws nothing red when the whole part is safer than the target", () => {
    const m = plotModel(passing.input)
    // 5.5 is past twice the target: the weakest spot is blue, and so is the rest.
    expect(Math.max(...m.t)).toBeLessThan(0.5)
  })

  it("anchors a factor of safety without a target to the yield definition, 1", () => {
    const m = plotModel({ ...safety, targetSafetyFactor: null })
    expect([m.range.min, m.range.max]).toEqual([0, 2])
    expect(m.target).toBeNull()
  })

  it("starts the displacement scale at 0, not at the smallest displacement", () => {
    const d = plate((x) => 0.2 + x / 100)
    const m = plotModel({
      field: "displacement",
      values: d.values,
      positions: d.positions,
      trusted: null,
      yieldStrength: 276,
      targetSafetyFactor: null,
      extremes: [],
      deformation: null,
    })
    expect(m.range.min).toBe(0)
    expect(m.ticks.at(-1)?.label).toBe(m.format(0))
    // A displacement plot has no yield marker.
    expect(m.yield).toBeNull()
  })

  it.each([
    [50, "inside", "Yield 50"],
    [276, "above", "Yield 276 above scale"],
    [4, "below", "Yield 4 below scale"],
  ] as const)("notes a yield of %d as %s the scale", (yieldStrength, where, text) => {
    const m = plotModel(vonMises({ yieldStrength }))
    expect(m.yield?.where).toBe(where)
    expect(m.notes).toContainEqual({ mark: "yield", text })
    if (where === "above") expect(m.yield?.t).toBe(1)
    if (where === "below") expect(m.yield?.t).toBe(0)
  })

  it("keeps an excluded singular peak out of the scale and says what it was", () => {
    const trusted = Uint8Array.from(stress.values, (_, i) =>
      (stress.positions[i * 3] ?? 0) > 90 ? 0 : 1,
    )
    const values = Float32Array.from(stress.values, (v, i) =>
      trusted[i] === 1 ? v : 400 + i / 1000,
    )
    const peak = Math.max(...values)
    const m = plotModel(vonMises({ values, trusted, singularities: [[100, 30, 0]], extremes: [] }))
    expect(m.range.max).toBeCloseTo(100, 3)
    expect(m.excluded?.count).toBe(trusted.filter((f) => f === 0).length)
    expect(m.excluded?.peak).toBeCloseTo(peak, 3)
    expect(m.notes).toContainEqual({
      mark: "hatch",
      text: `Hatched: singular, peak ${formatNumber(peak)}`,
    })
    expect(m.hatched?.[values.length - 1]).toBe(1)
  })

  it("prints callouts with the legend's digits and anchors them on the nearest vertex", () => {
    const m = plotModel(
      vonMises({ extremes: [{ label: "Max", at: [99.2, 31, 0.4], value: 109.98765 }] }),
    )
    const c = m.callouts[0]
    expect(c?.text).toBe(`${m.format(109.98765)} MPa`)
    expect(c?.text.split(" ")[0]?.split(".")[1]?.length).toBe(
      m.ticks[0]?.label.split(".")[1]?.length,
    )
    expect(c?.at).toEqual([100, 30, 0])
  })

  it("calls out only the extremes the field table names", () => {
    const m = plotModel(
      vonMises({
        extremes: [
          { label: "Max", at: [100, 30, 0], value: 110 },
          { label: "Min", at: [0, 30, 0], value: 10 },
        ],
      }),
    )
    expect(m.callouts.map((c) => c.label)).toEqual(["Max"])
  })

  it("exports one above-scale threshold", () => {
    expect(ABOVE_T).toBeGreaterThan(1)
  })
})

/** Saturated, not grey: on the part, not the background or a hatch. */
const coloured = ([r, g, b]: readonly number[]) =>
  Math.max(r ?? 0, g ?? 0, b ?? 0) - Math.min(r ?? 0, g ?? 0, b ?? 0) > 120

/** The colour two pixels inside the plate's left edge (x = 0, the minimum), clear of the callout. */
function leftEdge(input: PlotInput) {
  const { png } = renderImage({
    surface: { positions: sf.positions, indices: sf.indices },
    plot: plotModel(input),
    view: "+Z",
    width: 640,
    height: 400,
  })
  const img = decodePng(png, (b) => new Uint8Array(inflateSync(b)))
  const at = (x: number, y: number) => {
    const i = (y * img.width + x) * img.channels
    return [img.pixels[i] ?? 0, img.pixels[i + 1] ?? 0, img.pixels[i + 2] ?? 0] as const
  }
  // Right of the legend, find the plate on the middle row, then go a quarter of the way up.
  const row = Math.round(img.height / 2)
  let left = -1
  for (let x = 100; x < img.width && left < 0; x++) if (coloured(at(x, row))) left = x
  expect(left).toBeGreaterThan(0)
  let top = row
  while (top > 0 && coloured(at(left + 4, top - 1))) top--
  const red = (x: number, y: number) => {
    const [r, g, b] = at(x, y)
    return r > 200 && g < 110 && b < 60
  }
  let redPixels = 0
  for (let y = top; y < img.height; y++)
    for (let x = left; x < img.width - 60; x++) if (red(x, y)) redPixels++
  return { colour: at(left + 2, Math.round(top + (row - top) / 2)), redPixels }
}

describe("renderImage with a plot model", () => {
  it("draws the weakest spot red when it is below the target", () => {
    const { colour } = leftEdge(safety)
    const [r, g, b] = colour
    expect(r, `rgb(${r} ${g} ${b})`).toBeGreaterThan(200)
    expect(g, `rgb(${r} ${g} ${b})`).toBeLessThan(110)
    expect(b, `rgb(${r} ${g} ${b})`).toBeLessThan(60)
  })

  it("draws no red on a part that is safer than the target everywhere", () => {
    const { colour, redPixels } = leftEdge(passing.input)
    const [r, g, b] = colour
    expect(b, `rgb(${r} ${g} ${b})`).toBeGreaterThan(200)
    expect(r, `rgb(${r} ${g} ${b})`).toBeLessThan(60)
    expect(redPixels).toBe(0)
  })
})
