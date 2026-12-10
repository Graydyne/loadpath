import { inflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { renderImage } from "../src/headless"
import { ABOVE_T, plotModel, type PlotInput } from "../src/plot"
import { legendTitle, RESULT_FIELD_KEYS, RESULT_FIELD_PRESENTATION } from "../src/fields"
import { formatNumber } from "@loadpath/contracts"
import { decodePng } from "./headless/fixtures"
import { blendField, blendFlags, clipPlane, sectionCap } from "../src/section"
import { nodalField, skinOf, tetBox } from "./volume-fixture"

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

/** A plot of a field with singular regions: it says which vertices are trusted. */
type StressPlot = Extract<PlotInput, { readonly trusted: Uint8Array }>

const vonMises = (over: Partial<StressPlot> = {}): StressPlot => ({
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
})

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
  // A part with every factor of safety above 4 drew all blue on the old [0, 2 × target] scale,
  // and the hatched singular region was the only thing that stood out, so it read as the weak
  // spot. The scale runs from the trusted minimum (red) to max(2 × target, 2 × minimum), as
  // SolidWorks scales from the minimum (it caps at 100); the target is marked on it.
  it("runs the factor of safety scale from its trusted minimum, red, to twice the target", () => {
    const m = plotModel(safety)
    expect(m.inverted).toBe(true)
    expect([m.range.min, m.range.max]).toEqual([1.5, 4])
    const min = m.callouts[0]?.vertex ?? -1
    expect(sf.values[min]).toBe(1.5)
    expect(m.t[min]).toBe(1)
    // Past the cap is blue, never "above scale" grey; a note says so.
    expect(Math.min(...m.t)).toBe(0)
    expect(Math.max(...m.t)).toBeLessThanOrEqual(1)
    expect(m.notes).toContainEqual({ mark: "none", text: "Above 4: shown blue" })
    expect(m.notes.map((n) => n.mark)).not.toContain("above")
    // Ticks descend like every legend: the cap at the top (blue), the minimum at the bottom (red).
    expect(m.ticks[0]).toMatchObject({ t: 1, value: 4 })
    expect(m.ticks.at(-1)).toMatchObject({ t: 0, value: 1.5 })
    expect(m.barColour(1)).toBe(0)
    expect(m.barColour(0)).toBe(1)
    expect(m.target).toEqual({ value: 2, where: "inside", t: 0.2 })
    expect(m.notes).toContainEqual({ mark: "target", text: "Target 2" })
  })

  it("spreads the colours over a part safer than the target, up to twice its minimum", () => {
    const m = plotModel(passing.input)
    expect([m.range.min, m.range.max]).toEqual([5.5, 11])
    // The weakest spot is the red end; the target sits below the scale and the legend says so.
    expect(Math.max(...m.t)).toBe(1)
    expect(Math.min(...m.t)).toBe(0)
    expect(m.target).toMatchObject({ value: 2, where: "below" })
    expect(m.notes).toContainEqual({ mark: "target", text: "Target 2 below scale" })
  })

  it("caps a factor of safety without a target at twice the yield definition, 1", () => {
    const m = plotModel({ ...safety, targetSafetyFactor: null })
    expect([m.range.min, m.range.max]).toEqual([1.5, 3])
    expect(m.target).toBeNull()
  })

  it("keeps an excluded region out of the scale, hatched", () => {
    const trusted = new Uint8Array(sf.values.length).fill(1)
    trusted[0] = 0
    const low = Float32Array.from(sf.values, (v, i) => (i === 0 ? 0.2 : v))
    const m = plotModel({ ...safety, values: low, trusted })
    expect(m.range.min).toBeGreaterThan(0.2)
    expect(m.hatched?.[0]).toBe(1)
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
    const m = plotModel(
      vonMises({
        values,
        trusted,
        singularities: [
          { at: [100, 30, 0], name: "a sharp corner", stress: { first: 300, refined: 400 } },
        ],
        extremes: [],
      }),
    )
    expect(m.range.max).toBeCloseTo(100, 3)
    expect(m.excluded?.count).toBe(trusted.filter((f) => f === 0).length)
    expect(m.excluded?.peak).toBeCloseTo(peak, 3)
    expect(m.notes).toContainEqual({
      mark: "hatch",
      // The record's name and refined peak, not the hatched vertices' own max: one value everywhere.
      text: "Hatched: a sharp corner, 400 MPa left out",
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

  it("draws the weakest spot red on a part safer than the target too: the scale starts there", () => {
    const { colour } = leftEdge(passing.input)
    const [r, g, b] = colour
    expect(r, `rgb(${r} ${g} ${b})`).toBeGreaterThan(200)
    expect(b, `rgb(${r} ${g} ${b})`).toBeLessThan(60)
  })
})

const linearField = (x: number) => 10 + 2 * x

describe("a section view, as the headless renderer draws it", () => {
  // A 40 × 20 × 10 mm block, stress rising with x; its skin and its volume share their nodes,
  // like the server's skin and solved mesh.
  const box = tetBox([0, 0, 0], [40, 20, 10], 4)
  const skin = skinOf(box)
  const values = nodalField(box, linearField)
  const trusted = new Uint8Array(values.length).fill(1)
  const model = plotModel({
    field: "vonMises",
    values,
    positions: skin.positions,
    trusted,
    singularities: [],
    yieldStrength: null,
    targetSafetyFactor: null,
    extremes: [{ label: "Max", at: [40, 20, 10], value: 90 }],
    deformation: null,
  })
  const plane = clipPlane({ normal: "+X", at: 20 }, skin.positions)
  const cap = sectionCap(box, plane)
  const render = () =>
    renderImage({
      surface: skin,
      plot: model,
      view: "+X",
      width: 400,
      height: 300,
      section: {
        plane,
        cap,
        values: blendField(cap.blend, values),
        trusted: blendFlags(cap.blend, trusted),
        displacement: null,
      },
    })

  it("says where the section is and that the peak was cut away, instead of a leader to nothing", () => {
    const { annotations } = render()
    expect(annotations.title).toContain("Section at x = 20 mm")
    expect(annotations.callouts).toEqual([])
    expect(annotations.notes).toContain("Max 90 MPa, cut away by the section")
  })

  it("colours the cut face from the volume field on the plot's own scale", () => {
    const { png } = render()
    const img = decodePng(png, (b) => new Uint8Array(inflateSync(b)))
    // Looking from +X at the cut: the whole face is x = 20, one colour, the plot's tOf(50).
    const t = model.tOf(linearField(20))
    expect(t).toBeCloseTo(0.5, 6)
    const px = (x: number, y: number) => {
      const i = (y * img.width + x) * img.channels
      return [img.pixels[i] ?? 0, img.pixels[i + 1] ?? 0, img.pixels[i + 2] ?? 0]
    }
    // Rainbow at 0.5 is green: the middle of the image is green, not the grey part colour.
    const [r = 0, g = 0, b = 0] = px(Math.round(img.width * 0.6), Math.round(img.height * 0.55))
    expect(g, `rgb(${r} ${g} ${b})`).toBeGreaterThan(r)
    expect(g, `rgb(${r} ${g} ${b})`).toBeGreaterThan(b)
  })
})

describe("legend words", () => {
  it("show units without a caret", () => {
    for (const field of RESULT_FIELD_KEYS) {
      const p = RESULT_FIELD_PRESENTATION[field]
      for (const text of [legendTitle(field), p.unit ?? "", p.shortUnit ?? ""])
        expect(text, field).not.toMatch(/\^/)
    }
    expect(legendTitle("vonMises")).toBe("von Mises (MPa)")
  })
})
