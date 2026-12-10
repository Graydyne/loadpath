import { createHash } from "node:crypto"
import { inflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { RenderInputError, type RenderOptions, renderImage, renderPng } from "../../src/headless"
import { plotModel, type PlotInput } from "../../src/plot"
import { bracket, decodePng } from "./fixtures"

const decode = (png: Uint8Array) => decodePng(png, (b) => new Uint8Array(inflateSync(b)))
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")

const part = bracket(2)
const allTrusted = new Uint8Array(part.vonMises.length).fill(1)

/** Vertex `i` of a position array. */
const pointAt = (positions: Float32Array, i: number): readonly [number, number, number] => [
  positions[i * 3] ?? 0,
  positions[i * 3 + 1] ?? 0,
  positions[i * 3 + 2] ?? 0,
]

/** The summary's Max: the largest trusted value and where it is. */
function peak(values: Float32Array, positions: Float32Array, trusted: Uint8Array) {
  let best = -1
  for (let i = 0; i < values.length; i++)
    if (trusted[i] === 1 && (best < 0 || (values[i] ?? 0) > (values[best] ?? 0))) best = i
  return { label: "Max" as const, at: pointAt(positions, best), value: values[best] ?? 0 }
}

/** A plot of a field with singular regions: it says which vertices are trusted. */
type StressPlot = Extract<PlotInput, { readonly trusted: Uint8Array }>

const stress = (over: Partial<StressPlot> = {}) => {
  const trusted = over.trusted ?? allTrusted
  return plotModel({
    field: "vonMises",
    values: part.vonMises,
    positions: part.surface.positions,
    trusted,
    singularities: [],
    yieldStrength: 200,
    targetSafetyFactor: null,
    extremes: [peak(part.vonMises, part.surface.positions, trusted)],
    deformation: null,
    ...over,
  })
}

const still = {
  surface: part.surface,
  view: "iso",
  width: 800,
  height: 520,
  title: "Bracket static",
} as const
const results: RenderOptions = {
  ...still,
  plot: stress(),
  displacement: part.displacement,
  view: "iso",
  width: 800,
  height: 520,
  title: "Bracket static",
}
const setup: RenderOptions = {
  surface: part.surface,
  plot: null,
  view: "iso",
  width: 800,
  height: 520,
  glyphs: [{ kind: "load", faces: [part.faces.uprightTop], dir: [0, 0, -1] }],
}

/** The fixture's singular hot spot: the inside corner line x = 8, z = 8, as excluded vertices. */
const corner = (() => {
  const p = part.surface.positions
  const trusted = new Uint8Array(p.length / 3)
  let top = -Infinity
  for (let i = 0; i < trusted.length; i++) {
    const near = Math.hypot((p[i * 3] ?? 0) - 8, (p[i * 3 + 2] ?? 0) - 8) < 6
    trusted[i] = near ? 0 : 1
    if (!near) top = Math.max(top, part.vonMises[i] ?? 0)
  }
  return { trusted, peak: top }
})()
const singular: RenderOptions = {
  ...still,
  plot: stress({
    trusted: corner.trusted,
    singularities: [
      { at: [8, 20, 8], name: "a sharp corner", stress: { first: 118, refined: 152 } },
    ],
    yieldStrength: 276,
  }),
}

/** Count pixels in a rectangle that satisfy a predicate on [r, g, b]. */
function count(
  img: ReturnType<typeof decode>,
  pred: (r: number, g: number, b: number) => boolean,
  rect = { x: 0, y: 0, w: img.width, h: img.height },
) {
  let n = 0
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const i = (y * img.width + x) * img.channels
      if (pred(img.pixels[i] ?? 0, img.pixels[i + 1] ?? 0, img.pixels[i + 2] ?? 0)) n++
    }
  }
  return n
}
const saturated = (r: number, g: number, b: number) => Math.max(r, g, b) - Math.min(r, g, b) > 150
const accentBlue = (r: number, g: number, b: number) =>
  b > 200 && b - r > 90 && b - g > 40 && g > 100
const magenta = (r: number, g: number, b: number) => r > 170 && b > 190 && g < 130
const red = (r: number, g: number, b: number) => r > 200 && g < 140 && b < 140

const renderWithBadScalars = () =>
  renderPng({
    ...results,
    plot: plotModel({
      field: "displacement",
      values: new Float32Array(3),
      positions: new Float32Array(9),
      trusted: null,
      yieldStrength: null,
      targetSafetyFactor: null,
      extremes: [],
      deformation: null,
    }),
  })
// The two excluded-region greys (the above-scale grey and its dimmed stripe), shaded.
const stripes = (r: number, g: number, b: number) =>
  Math.max(r, g, b) - Math.min(r, g, b) < 14 && r > 40 && r < 90
const fixtureGreen = (r: number, g: number, b: number) => g > 150 && g - r > 60 && g - b > 20

const decimals = (s: string) => s.split(".")[1]?.length ?? 0

describe("renderPng", () => {
  it("produces a valid PNG of the requested size", () => {
    const img = decode(renderPng(results))
    expect(img.width).toBe(800)
    expect(img.height).toBe(520)
    expect(img.chunks).toEqual(["IHDR", "IDAT", "IEND"])
  })

  it("draws a colour legend on the left only when there are scalars", () => {
    const strip = { x: 0, y: 60, w: 70, h: 400 }
    const withLegend = count(decode(renderPng(results)), saturated, strip)
    const without = count(decode(renderPng(setup)), saturated, strip)
    expect(withLegend).toBeGreaterThan(2000)
    expect(without).toBe(0)
  })

  it("colours the contour from blue to red", () => {
    const img = decode(renderPng(results))
    expect(count(img, (r, g, b) => r > 220 && g < 60 && b < 60)).toBeGreaterThan(100)
    expect(count(img, (r, g, b) => b > 200 && r < 40 && g < 60)).toBeGreaterThan(1000)
  })

  it("tints highlighted faces with the accent blue", () => {
    const plain = count(decode(renderPng(setup)), accentBlue)
    const lit = count(
      decode(renderPng({ ...setup, highlightFaces: [part.faces.baseTop] })),
      accentBlue,
    )
    expect(lit - plain).toBeGreaterThan(5000)
  })

  it("draws load glyphs in magenta", () => {
    const withLoad = count(decode(renderPng(setup)), magenta)
    const none = count(decode(renderPng({ ...setup, glyphs: [] })), magenta)
    expect(withLoad).toBeGreaterThan(80)
    expect(none).toBe(0)
  })

  it("draws how an under-held part would move in the fail red, and says it", () => {
    const free = renderImage({
      ...setup,
      glyphs: [],
      motions: [
        { kind: "slide", axis: "X", vector: [1, 0, 0] },
        { kind: "turn", axis: "Z", vector: [0, 0, 1], through: [0, 0, 0] },
      ],
    })
    const held = renderImage({ ...setup, glyphs: [] })
    // The triad's X axis is red in both.
    expect(count(decode(free.png), red) - count(decode(held.png), red)).toBeGreaterThan(400)
    expect(free.annotations.notes).toEqual(["Free to slide along X and turn about Z."])
    expect(free.annotations.key).toContain("Free to slide along X and turn about Z")
    expect(held.annotations.notes).toEqual([])
  })

  it("is deterministic for the same input and changes with the view", () => {
    const a = sha(renderPng(results))
    expect(sha(renderPng(results))).toBe(a)
    expect(sha(renderPng({ ...results, view: "+X" }))).not.toBe(a)
  })

  it("renders 200k triangles at 1200×800 in under a second of CPU time", () => {
    const big = bracket(0.38)
    expect(big.surface.indices.length / 3).toBeGreaterThan(200_000)
    const bigTrusted = new Uint8Array(big.vonMises.length).fill(1)
    const bigPlot = plotModel({
      field: "vonMises",
      values: big.vonMises,
      positions: big.surface.positions,
      trusted: bigTrusted,
      singularities: [],
      yieldStrength: null,
      targetSafetyFactor: null,
      extremes: [peak(big.vonMises, big.surface.positions, bigTrusted)],
      deformation: null,
    })
    renderPng({
      ...results,
      surface: big.surface,
      plot: bigPlot,
      displacement: big.displacement,
      width: 320,
      height: 200,
    }) // warm up
    // CPU time on this thread, best of three: what the renderer costs, not how long the OS left it
    // waiting. Wall-clock time read 3 to 4.6 s with many suites running at once, while the render
    // itself costs about 0.35 s.
    // Stops at the first render inside the budget: the others only help a render that was not.
    let best = Infinity
    for (let i = 0; i < 3 && best >= 1000; i++) {
      const t0 = process.threadCpuUsage()
      renderPng({
        ...results,
        surface: big.surface,
        plot: bigPlot,
        displacement: big.displacement,
        width: 1200,
        height: 800,
      })
      const used = process.threadCpuUsage(t0)
      best = Math.min(best, (used.user + used.system) / 1000)
    }
    expect(best).toBeLessThan(1000)
    // The budget is the CPU time above; the wall clock only guards against a hang, since a loaded
    // machine stretches it several times over (Vitest's 5 s default failed at load 47).
  }, 60_000)

  it("rejects inconsistent buffers with an actionable fix", () => {
    expect(renderWithBadScalars).toThrow(RenderInputError)
    try {
      renderWithBadScalars()
    } catch (e) {
      expect(e).toBeInstanceOf(RenderInputError)
      if (e instanceof RenderInputError) {
        expect(e.code).toBe("InvalidRenderInput")
        expect(e.fix).toMatch(/one scalar per surface vertex/)
        expect(e.message).toMatch(/plot has 3 values/)
      }
    }
    expect(() =>
      renderPng({
        ...setup,
        surface: { positions: part.surface.positions, indices: part.surface.indices },
        highlightFaces: [1],
      }),
    ).toThrow(/faceIds/)
  })

  it("titles contours the SolidWorks way: study · plot, legend with units, deformation scale", () => {
    const { annotations } = renderImage({
      ...results,
      plot: stress({ deformation: { scale: 250, auto: false } }),
    })
    // One title line; the deformation scale is a legend footer note in normal ink, as in the app.
    expect(annotations.title).toEqual(["Bracket static · Stress1 (von Mises)"])
    expect(annotations.notes).toContain("Deformation ×250")
    expect(annotations.legend?.heading).toBe("von Mises (MPa)")
    const disp = renderImage({
      ...results,
      plot: plotModel({
        field: "displacement",
        values: part.vonMises.map((v) => v / 1000),
        positions: part.surface.positions,
        trusted: null,
        yieldStrength: null,
        targetSafetyFactor: null,
        extremes: [],
        deformation: null,
      }),
    })
    expect(disp.annotations.legend?.heading).toBe("URES (mm)")
    expect(disp.annotations.title[0]).toBe("Bracket static · Displacement1 (Res disp)")
    const sf = part.vonMises.map((v) => 276 / v)
    const min = sf.indexOf(Math.min(...sf))
    const fos = renderImage({
      ...still,
      plot: plotModel({
        field: "safetyFactor",
        values: sf,
        positions: part.surface.positions,
        trusted: allTrusted,
        singularities: [],
        yieldStrength: 276,
        targetSafetyFactor: 2,
        extremes: [
          {
            label: "Min",
            at: pointAt(part.surface.positions, min),
            value: sf[min] ?? 0,
          },
        ],
        deformation: null,
      }),
    })
    expect(fos.annotations.legend?.heading).toBe("Factor of Safety")
    expect(fos.annotations.callouts.map((c) => c.text.split(" ")[0])).toEqual(["Min"])
  })

  it("prints callouts with the legend's digits, never more", () => {
    const { annotations } = renderImage(results)
    const tickDecimals = decimals(annotations.legend?.ticks[0] ?? "")
    for (const c of annotations.callouts) {
      expect(decimals(c.text.split(" ")[1] ?? ""), c.text).toBe(tickDecimals)
    }
  })

  it("keeps an excluded singularity out of the legend and Max callout, hatched and labelled", () => {
    const { png, annotations } = renderImage(singular)
    const legendMax = annotations.legend?.range[1] ?? NaN
    expect(legendMax).toBeCloseTo(corner.peak, 3)
    // The trusted peak is on the upright's back face (x = 0), which the iso camera cannot see:
    // a note says so instead of a leader pointing at whatever is in front of it.
    expect(annotations.callouts.some((c) => c.text.startsWith("Max"))).toBe(false)
    expect(annotations.notes).toContain(
      `Max ${annotations.legend?.ticks[0]} MPa, hidden in this view`,
    )
    // From the back, the same peak gets a callout at a trusted vertex away from the corner.
    const back = renderImage({ ...singular, view: "-X" }).annotations
    const max = back.callouts.find((c) => c.text.startsWith("Max "))
    expect(max?.text).toBe(`Max ${back.legend?.ticks[0]} MPa`)
    expect(Math.hypot((max?.at[0] ?? 8) - 8, (max?.at[2] ?? 8) - 8)).toBeGreaterThanOrEqual(6)
    // Same words as the app's callouts and legend footer.
    expect(annotations.callouts.map((c) => c.text)).toContain(
      "A sharp corner, left out: 118 → 152 MPa when refined",
    )
    expect(annotations.notes.includes("Hatched: a sharp corner, 152 MPa left out")).toBe(true)
    const hatched = count(decode(png), stripes)
    const plain = count(decode(renderPng(results)), stripes)
    expect(hatched - plain).toBeGreaterThan(1500)
  })

  it("draws fixtures only on the visible part of their faces and says what is hidden", () => {
    const visible = renderImage({
      ...setup,
      glyphs: [{ kind: "fixture", faces: [part.faces.baseTop] }],
    })
    const partArea = { x: 60, y: 0, w: 620, h: 460 } // clear of the key and the axis triad
    expect(count(decode(visible.png), fixtureGreen, partArea)).toBeGreaterThan(150)
    expect(visible.annotations.key).toEqual(["Fixture"])
    // The base underside faces away from the iso camera: no arrow floats in front of the part.
    const hidden = renderImage({
      ...setup,
      glyphs: [{ kind: "fixture", faces: [part.faces.baseBottom] }],
    })
    expect(count(decode(hidden.png), fixtureGreen, partArea)).toBe(0)
    expect(hidden.annotations.key).toEqual(["Fixture (1 face hidden in this view)"])
  })
})
