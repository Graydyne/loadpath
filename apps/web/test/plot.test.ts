import { describe, expect, it } from "vitest"
import { type FaceId, type StaticSummary, type RunInfo, VersionSchema } from "@loadpath/contracts"
import { drawnPlot, plotField } from "../src/lib/plot"
import { thermalFixture } from "../src/gallery/fixtures"
import type { ResultScene, StressScene } from "../src/state/scene-loader"

const TEST_RUN: RunInfo = {
  toolchain: {
    loadpath: VersionSchema.make("0.0.0"),
    ccx: VersionSchema.make("2.24"),
    linearSolver: "pastix",
    gmsh: VersionSchema.make("4.15.2"),
    occ: VersionSchema.make("8.0.2"),
    elementType: "C3D10",
    meshSize: 2,
  },
  change: null,
}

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
    stress: {
      vonMises: Float32Array.of(10, 40, 70, 100, 400),
      displacement: new Float32Array(15),
      displacementMagnitude: Float32Array.of(0, 0.1, 0.5, 0.2, 0.05),
      // P1, P2, P3 per vertex: P1 tension, P3 compression.
      principal: Float32Array.of(5, 0, -1, 20, 0, -4, 35, 0, -7, 50, 0, -10, 200, 0, -40),
      safetyFactor: Float32Array.of(27.6, 6.9, 3.94, 2.76, 0.69),
      vonMisesElement: Float32Array.of(12, 46, 81, 118, 520),
      error: Float32Array.of(0.01, 0.03, 0.08, 0.12, 0.9),
      trusted: Uint8Array.of(1, 1, 1, 1, 0),
      plasticStrain: null,
      damage: null,
    },
    heat: null,
  }
}

function stressOf(r: ResultScene): StressScene {
  if (r.stress === null) throw new Error("no stress")
  return r.stress
}

function summary(): StaticSummary {
  const at = [0, 0, 0] as const
  return {
    analysis: "static",
    status: "ok",
    verdict: {
      outcome: "unchecked",
      headline: "",
      detail: "",
      pass: null,
      motion: { kind: "small", share: 0.001 },
      missed: [],
      notes: [],
    },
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
      safetyFactor: { min: 2.76, target: 2, belowTarget: 0 },
    },
    reactions: [],
    appliedTotal: [0, 0, 0],
    mesh: { nodes: 5, elements: 1, size: 1 },
    run: TEST_RUN,
    singularities: [
      {
        at: [9, 9, 9],
        region: "corner",
        growthPct: 40,
        stress: { first: 285.7, refined: 400 },
        why: "",
        advice: "",
      },
    ],
    limits: { yield: 276, maxDisplacement: null },
    units: { length: "mm", force: "N", stress: "MPa" },
  }
}

const NO_OPTIONS = { deformation: null } as const

const field = (plot: Parameters<typeof plotField>[0]) => {
  const f = plotField(plot, scene(), summary(), NO_OPTIONS)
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
      plotField(
        "safetyFactor",
        { ...scene(), stress: { ...stressOf(scene()), safetyFactor: null } },
        summary(),
        NO_OPTIONS,
      ),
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

  it("draws element values for the stress plot only when the switch says element", () => {
    expect(drawnPlot("vonMises", "element", "contour")).toBe("vonMisesElement")
    expect(drawnPlot("vonMises", "averaged", "contour")).toBe("vonMises")
    expect(drawnPlot("error", "element", "contour")).toBe("error")
    expect(drawnPlot("safetyFactor", "element", "contour")).toBe("safetyFactor")
  })

  it("draws the safety factor below / meets the target only on the safety-factor plot", () => {
    expect(drawnPlot("safetyFactor", "averaged", "belowTarget")).toBe("belowTarget")
    expect(drawnPlot("vonMises", "averaged", "belowTarget")).toBe("vonMises")
    const f = field("belowTarget")
    expect(f.valueAt(3)).toBeCloseTo(2.76, 6)
    expect(f.model.scheme).toBe("twoTone")
  })

  it("plots P1 and P3 from the principal stresses, on a scale centred on zero", () => {
    const p1 = field("principalMax")
    const p3 = field("principalMin")
    expect([p1.valueAt(3), p3.valueAt(3)]).toEqual([50, -10])
    expect(p1.model.range.min).toBe(-p1.model.range.max)
    expect(p1.trustedAt(4)).toBe(false)
    expect(p1.unit).toBe("MPa")
  })

  it("passes the person's view options through to the model", () => {
    const f = plotField("vonMises", scene(), summary(), {
      deformation: { scale: 12, auto: true },
      undeformed: true,
      range: { max: 50 },
      isolate: true,
    })
    expect(f?.model.range.max).toBe(50)
    expect(f?.model.undeformed).toBe(true)
    expect(f?.model.isolate).toBe(true)
    expect(f?.model.notes.map((n) => n.text)).toContain("Deformation ×12, automatic")
  })

  it("plots element stress and the error estimate from their own fields, singular vertices hatched", () => {
    const element = field("vonMisesElement")
    expect(element.valueAt(3)).toBe(118)
    expect(element.model.range.max).toBeCloseTo(118, 6)
    expect(element.model.notes.map((n) => n.text)).toContain("Element values, not averaged")
    const error = field("error")
    expect(error.unit).toBe("")
    expect(error.trusted[4]).toBe(0)
    expect(error.model.range.max).toBeCloseTo(0.12, 6)
  })
})

/** A heat run alone: temperatures from 21 to 84 °C on the five vertices, no stress. */
function heatScene(): ResultScene {
  const positions = new Float32Array(15)
  positions.set([0, 0, 0], 0)
  positions.set([10, 20, 30], 12)
  return {
    key: "heat",
    surface: {
      faceIds: [],
      positions,
      indices: new Uint32Array(),
      triangleFace: new Uint32Array(),
    },
    stress: null,
    heat: {
      temperature: Float32Array.of(21.3, 40, 60, 70, 84.2),
      heatFlux: Float32Array.of(10, 200, 900, 1820, 300),
      time: null,
    },
  }
}

describe("heat plots", () => {
  it("draws temperature with its legend, Max and Min where the summary puts them", () => {
    const f = plotField("temperature", heatScene(), thermalFixture(), NO_OPTIONS)
    expect(f?.model.heading).toBe("Temperature (°C)")
    expect(f?.model.callouts.map((c) => c.text)).toEqual(["84.2 °C", "21.3 °C"])
    expect(f?.unit).toBe("°C")
    expect(f?.trustedAt(4)).toBe(true)
  })

  it("draws heat flux with a Max only", () => {
    const f = plotField("heatFlux", heatScene(), thermalFixture(), NO_OPTIONS)
    expect(f?.model.heading).toBe("Heat flux (W/m²)")
    expect(f?.model.callouts.map((c) => c.label)).toEqual(["Max"])
  })

  it("never deforms a heat run alone, and has no stress plot", () => {
    const f = plotField("temperature", heatScene(), thermalFixture(), {
      deformation: { scale: 12, auto: true },
    })
    expect(f?.model.deformation).toBeNull()
    expect(plotField("vonMises", heatScene(), thermalFixture(), NO_OPTIONS)).toBeNull()
  })

  it("has no temperature plot on a static run", () => {
    expect(plotField("temperature", scene(), summary(), NO_OPTIONS)).toBeNull()
  })
})
