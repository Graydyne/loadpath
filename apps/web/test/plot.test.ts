import { describe, expect, it } from "vitest"
import type { FaceId, StaticSummary } from "@loadpath/contracts"
import { plotField } from "../src/lib/plot"
import type { ResultScene } from "../src/state/scene-loader"

/** Five skin vertices: a smooth field from 10 to 100 MPa plus one singular corner at 400 MPa. */
function scene(): ResultScene {
  return {
    key: "skin",
    surface: {
      faceIds: [],
      positions: new Float32Array(15),
      indices: new Uint32Array(),
      triangleFace: new Uint32Array(),
    },
    vonMises: Float32Array.of(10, 40, 70, 100, 400),
    displacement: new Float32Array(15),
    displacementMagnitude: Float32Array.of(0, 0.1, 0.5, 0.2, 0.05),
    principal: new Float32Array(15),
    safetyFactor: Float32Array.of(27.6, 6.9, 3.94, 2.76, 0.69),
    trusted: Uint8Array.of(1, 1, 1, 1, 0),
  }
}

function summary(): StaticSummary {
  const at = [0, 0, 0] as const
  return {
    analysis: "static",
    status: "ok",
    verdict: { outcome: "unchecked", headline: "", detail: "", pass: null, notes: [] },
    quality: { badge: "amber", checks: [] },
    peaks: {
      governing: { at, region: "", faces: ["f1" as FaceId] },
      vonMises: {
        value: 100,
        unit: "MPa",
        trusted: true,
        min: { value: 10, at: [1, 0, 0], region: "" },
      },
      displacement: {
        value: 0.5,
        unit: "mm",
        at,
        region: "",
        min: { value: 0, at: [2, 0, 0], region: "" },
      },
      safetyFactor: { min: 2.76, target: 2 },
    },
    reactions: [],
    appliedTotal: [0, 0, 0],
    mesh: { nodes: 5, elements: 1, size: 1 },
    singularities: [{ at: [9, 9, 9], region: "corner", growthPct: 40, why: "", advice: "" }],
    limits: { yield: 276, maxDisplacement: null },
    units: { length: "mm", force: "N", stress: "MPa" },
  }
}

const field = (plot: "vonMises" | "displacement" | "safetyFactor") => {
  const f = plotField(plot, scene(), summary(), null)
  if (f === null) throw new Error(`no ${plot} field`)
  return f
}

// The plot rules themselves are tested once, in @loadpath/viewport (plot.test.ts); these pin what
// the browser adds: the shader's trust attribute, probe lookups and the summary's callouts.
describe("plotField", () => {
  it("hatches excluded singular vertices and leaves them out of the von Mises range", () => {
    const f = field("vonMises")
    expect(f.model.range.max).toBeCloseTo(100, 6)
    expect(f.trusted[4]).toBe(0)
    expect(f.trusted[3]).toBe(1)
    expect(f.model.excluded).toEqual({ count: 1, peak: 400 })
    expect(f.trustedAt(4)).toBe(false)
    expect(f.valueAt(4)).toBe(400)
  })

  it("hatches the same vertices in the factor-of-safety plot", () => {
    expect(field("safetyFactor").trusted[4]).toBe(0)
  })

  // A -1 sentinel for excluded vertices interpolated to [-0.5, 0) across boundary triangles, which
  // the shader clamped to the colormap minimum: a false blue rim of "lowest stress" around every
  // hatched region. Validity rides in its own attribute and values stay real.
  it.each(["vonMises", "safetyFactor"] as const)(
    "keeps %s values real at excluded vertices, never a below-range sentinel",
    (plot) => {
      for (const x of field(plot).model.t) expect(x).toBeGreaterThanOrEqual(0)
    },
  )

  it("never hatches displacement, which singularities do not affect", () => {
    const f = field("displacement")
    expect(f.model.excluded).toBeNull()
    expect(f.trusted.every((x) => x === 1)).toBe(true)
  })

  // Red at the trusted minimum, blue from max(2 × target, 2 × minimum) up, the target marked:
  // the same rule the PNG draws (packages/viewport plot.ts).
  it("colours the factor of safety from its trusted minimum, with the target marked", () => {
    const { model } = field("safetyFactor")
    const values = [...model.values]
    const trustedMin = Math.min(...values.filter((_, i) => model.hatched?.[i] !== 1))
    const target = 2
    expect(trustedMin).toBeCloseTo(2.76, 2)
    expect(model.range).toEqual({ min: trustedMin, max: Math.max(2 * target, 2 * trustedMin) })
    expect(model.t[3]).toBe(1) // the trusted minimum is the red end
    expect(model.t[0]).toBe(0) // 27.6, past the cap: blue
    // A value between is placed linearly on the inverted scale.
    const i = values.findIndex((v) => v > model.range.min && v < model.range.max)
    if (i >= 0)
      expect(model.t[i]).toBeCloseTo(
        1 - ((values[i] ?? 0) - model.range.min) / (model.range.max - model.range.min),
        6,
      )
    expect(model.target).toMatchObject({ value: target, where: "below" })
  })

  it("has no factor-of-safety plot without a yield strength", () => {
    expect(
      plotField("safetyFactor", { ...scene(), safetyFactor: null }, summary(), null),
    ).toBeNull()
  })

  it.each([
    ["vonMises", "MPa"],
    ["displacement", "mm"],
    ["safetyFactor", ""],
  ] as const)("reads %s probes in %s", (plot, unit) => {
    expect(field(plot).unit).toBe(unit)
  })

  it.each([
    ["vonMises", ["Max"]],
    ["displacement", ["Max"]],
    ["safetyFactor", ["Min"]],
  ] as const)("calls out the %s extremes the summary locates", (plot, labels) => {
    expect(field(plot).model.callouts.map((c) => c.label)).toEqual(labels)
  })
})
