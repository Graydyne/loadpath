import { inflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { sampleColormap, TWO_TONE, unit } from "../src/colormap"
import { renderImage } from "../src/headless"
import { plotColormap, plotModel, type PlotInput } from "../src/plot"
import { bracket, decodePng } from "./headless/fixtures"

/*
 * The result-plot options from the SolidWorks Simulation study (deformation scale, legend range,
 * the below-target view, principal stress, hot-spot evidence and isolate), at the plot model and
 * the PNG renderer: the app draws the same model, so what is pinned here is what both show.
 */

const decode = (png: Uint8Array) => decodePng(png, (b) => new Uint8Array(inflateSync(b)))

/** Five vertices along x: a smooth 10–100 MPa field and one singular corner at 400 MPa. */
const positions = Float32Array.from({ length: 15 }, (_, i) => (i % 3 === 0 ? i : 0))
const trusted = Uint8Array.of(1, 1, 1, 1, 0)
/** A plot of a field with singular regions: it says which vertices are trusted. */
type StressPlot = Extract<PlotInput, { readonly trusted: Uint8Array }>

const stressInput = (over: Partial<StressPlot> = {}): StressPlot => ({
  field: "vonMises",
  values: Float32Array.of(10, 40, 70, 100, 400),
  positions,
  trusted,
  singularities: [{ at: [12, 0, 0], name: "a sharp corner", stress: { first: 118, refined: 152 } }],
  yieldStrength: 276,
  targetSafetyFactor: 2,
  extremes: [],
  deformation: null,
  ...over,
})

const sf = Float32Array.of(27.6, 6.9, 3.94, 1.5, 0.69)
const safetyInput = (field: "safetyFactor" | "belowTarget", over: Partial<StressPlot> = {}) =>
  stressInput({ field, values: sf, ...over })

const note = (d: PlotInput["deformation"]) =>
  plotModel(stressInput({ deformation: d })).notes.map((n) => n.text)

/** Saturated pixels: the contour's colour, not the grey part or the background. */
const coloured = (png: Uint8Array) => {
  const img = decode(png)
  const c = img.channels
  let k = 0
  for (let i = 0; i < img.width * img.height; i++) {
    const [r, g, b] = [
      img.pixels[i * c] ?? 0,
      img.pixels[i * c + 1] ?? 0,
      img.pixels[i * c + 2] ?? 0,
    ]
    if (Math.max(r, g, b) - Math.min(r, g, b) > 90) k += 1
  }
  return k
}

describe("deformation scale", () => {
  it("says the factor and how it was chosen, whatever it is", () => {
    expect(note({ scale: 120, auto: true })).toContain("Deformation ×120, automatic")
    expect(note({ scale: 1, auto: false })).toContain("Deformation ×1, true scale")
    expect(note({ scale: 50, auto: false })).toContain("Deformation ×50")
    expect(note(null).some((t) => t.startsWith("Deformation"))).toBe(false)
  })

  it("outlines the undeformed shape only over a deformed one", () => {
    expect(plotModel(stressInput({ undeformed: true })).undeformed).toBe(false)
    const m = plotModel(stressInput({ undeformed: true, deformation: { scale: 5, auto: false } }))
    expect(m.undeformed).toBe(true)
    expect(m.notes.map((n) => n.text)).toContain("Outline: the undeformed shape")
  })
})

describe("legend range", () => {
  it("is automatic over the trusted values, the singular peak left out", () => {
    const m = plotModel(stressInput())
    expect([m.range.min, m.range.max]).toEqual([10, 100])
    expect(m.rangeSource).toBe("auto")
  })

  it('"limit" ends a stress scale at yield, a safety-factor scale at the target', () => {
    const vm = plotModel(stressInput({ range: "limit" }))
    expect([vm.range.min, vm.range.max, vm.rangeSource]).toEqual([10, 276, "limit"])
    expect(vm.notes.map((n) => n.text)).toContain("Scale ends at yield")
    const fos = plotModel(safetyInput("safetyFactor", { range: "limit" }))
    expect([fos.range.min, fos.range.max]).toEqual([0, 2])
    expect(fos.notes.map((n) => n.text)).toContain("Scale ends at the target")
  })

  it("takes a max of its own, keeps the min automatic, and greys what is above it", () => {
    const m = plotModel(stressInput({ range: { max: 50 } }))
    expect([m.range.min, m.range.max, m.rangeSource]).toEqual([10, 50, "set"])
    expect(m.t[3]).toBeGreaterThan(1)
    expect(m.notes).toContainEqual({ mark: "above", text: "Above 50 MPa" })
    expect(m.notes.map((n) => n.text)).toContain("Scale set, not automatic")
  })

  it("never turns upside down when one bound crosses the automatic other", () => {
    const m = plotModel(stressInput({ range: { max: 5 } }))
    expect(m.range.min).toBeLessThan(m.range.max)
  })

  it("falls back to automatic, and says nothing, where the field has no limit", () => {
    const m = plotModel({
      ...stressInput({ range: "limit" }),
      field: "displacement",
      trusted: null,
    })
    expect(m.rangeSource).toBe("auto")
  })
})

describe("below-target view", () => {
  it("splits at the target: below it red, the rest neutral, whatever the person's map", () => {
    const m = plotModel(safetyInput("belowTarget", { belowTarget: 0.031 }))
    expect(plotColormap(m, "turbo")).toBe("twoTone")
    const colour = (v: number) => sampleColormap("twoTone", unit(m.tOf(v)))
    expect(colour(1.5)).toEqual(TWO_TONE.below)
    expect(colour(2.5)).toEqual(TWO_TONE.meets)
    expect(m.ticks.map((t) => t.label)).toEqual(["2"])
    expect(m.notes.slice(0, 2)).toEqual([
      { mark: "below", text: "Below target 2: 3% of the volume" },
      { mark: "meets", text: "Meets the target" },
    ])
  })

  it("splits at 1, yield, with no target set, and says so", () => {
    const m = plotModel(safetyInput("belowTarget", { targetSafetyFactor: null, belowTarget: 0 }))
    expect(m.notes[0]?.text).toBe("Below 1, yield (no target set): 0% of the volume")
    expect(sampleColormap("twoTone", unit(m.tOf(0.9)))).toEqual(TWO_TONE.below)
  })
})

describe("principal stress", () => {
  const signed = Float32Array.of(-80, -20, 0, 30, 500)
  it("centres a diverging map on zero: blue compression, red tension", () => {
    const m = plotModel(stressInput({ field: "principalMax", values: signed }))
    expect(plotColormap(m, "rainbow")).toBe("diverging")
    expect(m.range.min).toBe(-m.range.max)
    expect(m.tOf(0)).toBeCloseTo(0.5, 6)
    const [r, , b] = sampleColormap("diverging", unit(m.tOf(30)))
    expect(r).toBeGreaterThan(b)
    expect(m.heading).toBe("Principal stress P1 (MPa)")
  })

  it('runs "limit" from −yield to yield', () => {
    const m = plotModel(stressInput({ field: "principalMin", values: signed, range: "limit" }))
    expect([m.range.min, m.range.max]).toEqual([-276, 276])
  })
})

describe("hot-spot evidence", () => {
  it("labels a singular spot with both meshes' stress", () => {
    expect(plotModel(stressInput()).singularities).toEqual([
      { at: [12, 0, 0], label: "A sharp corner, left out: 118 → 152 MPa when refined" },
    ])
  })

  it("isolates only when there is a singular region to keep", () => {
    expect(plotModel(stressInput({ isolate: true })).isolate).toBe(true)
    const none = plotModel(stressInput({ isolate: true, trusted: new Uint8Array(5).fill(1) }))
    expect(none.isolate).toBe(false)
  })
})

describe("the PNG renderer", () => {
  const part = bracket(2)
  const n = part.vonMises.length
  const corner = Uint8Array.from({ length: n }, (_, i) => {
    const p = part.surface.positions
    return Math.hypot((p[i * 3] ?? 0) - 8, (p[i * 3 + 2] ?? 0) - 8) < 6 ? 0 : 1
  })
  const plot = (over: Partial<StressPlot>) =>
    plotModel({
      field: "vonMises",
      values: part.vonMises,
      positions: part.surface.positions,
      trusted: corner,
      singularities: [
        { at: [8, 20, 8], name: "a sharp corner", stress: { first: 118, refined: 152 } },
      ],
      yieldStrength: 276,
      targetSafetyFactor: null,
      extremes: [],
      deformation: null,
      ...over,
    })
  const render = (over: Partial<StressPlot>, displacement?: Float32Array) =>
    renderImage({
      surface: part.surface,
      plot: plot(over),
      view: "iso",
      width: 640,
      height: 420,
      ...(displacement ? { displacement } : {}),
    })

  it("dims everything but the hatched spot in an isolate view", () => {
    const shown = coloured(render({}).png)
    const isolated = coloured(render({ isolate: true }).png)
    expect(isolated).toBeLessThan(shown * 0.4)
  })

  it("draws the undeformed outline over a deformed result, and notes it", () => {
    const deformed = { deformation: { scale: 60, auto: false } }
    const without = render(deformed, part.displacement)
    const withOutline = render({ ...deformed, undeformed: true }, part.displacement)
    expect(withOutline.annotations.notes).toContain("Outline: the undeformed shape")
    expect(withOutline.png).not.toEqual(without.png)
  })

  it("prints the evidence beside the hatched spot", () => {
    expect(render({}).annotations.callouts.map((c) => c.text)).toContain(
      "A sharp corner, left out: 118 → 152 MPa when refined",
    )
  })
})
