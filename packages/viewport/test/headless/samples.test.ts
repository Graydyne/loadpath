/**
 * Writes sample renders for visual review when LOADPATH_RENDER_SAMPLES=<dir> is set:
 *   LOADPATH_RENDER_SAMPLES=/tmp/out pnpm vitest run --project viewport samples
 */
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "vitest"
import { renderPng } from "../../src/headless"
import { plotModel, type SummaryExtreme } from "../../src/plot"
import { bracket } from "./fixtures"

const dir = process.env.LOADPATH_RENDER_SAMPLES

describe.skipIf(!dir)("render samples", () => {
  it("writes sample PNGs", () => {
    const out = dir ?? "."
    const b = bracket(1)
    const glyphs = [
      { kind: "fixture" as const, faces: [b.faces.baseBottom, b.faces.baseTop] },
      { kind: "load" as const, faces: [b.faces.uprightTop], dir: [0, 0, -1] as const },
    ]
    /** The summary's extreme for a field: the largest (or smallest) value and where it is. */
    const extreme = (values: Float32Array, label: "Max" | "Min"): SummaryExtreme => {
      let i = 0
      values.forEach((v, k) => {
        if (label === "Max" ? v > (values[i] ?? 0) : v < (values[i] ?? 0)) i = k
      })
      const p = b.surface.positions
      return {
        label,
        at: [p[i * 3] ?? 0, p[i * 3 + 1] ?? 0, p[i * 3 + 2] ?? 0],
        value: values[i] ?? 0,
      }
    }
    const trusted = new Uint8Array(b.vonMises.length).fill(1)
    const common = {
      positions: b.surface.positions,
      targetSafetyFactor: 2,
      yieldStrength: 276,
    }
    const vm = (yieldStrength: number, deformation: { scale: number; trueScale: boolean } | null) =>
      plotModel({
        ...common,
        field: "vonMises",
        values: b.vonMises,
        trusted,
        singularities: [],
        yieldStrength,
        extremes: [extreme(b.vonMises, "Max")],
        deformation,
      })
    const dispValues = Float32Array.from({ length: b.vonMises.length }, (_, i) =>
      Math.hypot(b.displacement[i * 3] ?? 0, b.displacement[i * 3 + 2] ?? 0),
    )
    const sfValues = b.vonMises.map((v) => 276 / Math.max(v, 1e-6))
    const time = (name: string, f: () => Uint8Array) => {
      const t0 = performance.now()
      const png = f()
      console.warn(`${name}: ${(performance.now() - t0).toFixed(0)} ms, ${png.length} bytes`)
      writeFileSync(join(out, name), png)
    }
    time("render-vonmises-iso.png", () =>
      renderPng({
        surface: b.surface,
        plot: vm(276, null),
        displacement: b.displacement,
        view: "iso",
        width: 1200,
        height: 800,
        title: "Bracket static",
      }),
    )
    time("render-setup-iso.png", () =>
      renderPng({
        surface: b.surface,
        plot: null,
        view: "iso",
        width: 1200,
        height: 800,
        glyphs,
        highlightFaces: [b.faces.uprightTop],
        title: "Bracket static",
      }),
    )
    time("render-vonmises-front-light.png", () =>
      renderPng({
        surface: b.surface,
        plot: vm(276, { scale: 40, trueScale: false }),
        displacement: b.displacement,
        view: "-Y",
        width: 1200,
        height: 800,
        background: "light",
        title: "Bracket static",
      }),
    )
    time("render-disp-turbo-small.png", () =>
      renderPng({
        surface: b.surface,
        plot: plotModel({
          ...common,
          field: "displacement",
          values: dispValues,
          trusted: null,
          extremes: [extreme(dispValues, "Max")],
          deformation: null,
        }),
        view: "+X",
        width: 600,
        height: 400,
        colormap: "turbo",
        title: "Bracket static",
      }),
    )
    time("render-setup-top-light.png", () =>
      renderPng({
        surface: b.surface,
        plot: null,
        view: "+Z",
        width: 900,
        height: 700,
        glyphs,
        highlightFaces: [b.faces.uprightTop, b.faces.bossCap],
        background: "light",
        title: "Bracket static",
      }),
    )
    time("render-large.png", () =>
      renderPng({
        surface: b.surface,
        plot: vm(200, null),
        view: "iso",
        width: 2000,
        height: 1300,
        title: "Bracket static",
      }),
    )
    time("render-safety-factor-iso.png", () =>
      renderPng({
        surface: b.surface,
        plot: plotModel({
          ...common,
          field: "safetyFactor",
          values: sfValues,
          trusted,
          singularities: [],
          extremes: [extreme(sfValues, "Min")],
          deformation: null,
        }),
        view: "iso",
        width: 1200,
        height: 800,
        title: "Bracket static",
      }),
    )
    time("render-displacement-iso.png", () =>
      renderPng({
        surface: b.surface,
        plot: plotModel({
          ...common,
          field: "displacement",
          values: dispValues,
          trusted: null,
          extremes: [extreme(dispValues, "Max")],
          deformation: null,
        }),
        view: "iso",
        width: 1200,
        height: 800,
        title: "Bracket static",
      }),
    )
    const big = bracket(0.38)
    console.warn(`big: ${big.surface.indices.length / 3} triangles`)
    time("render-perf-200k.png", () =>
      renderPng({
        surface: big.surface,
        plot: plotModel({
          ...common,
          field: "vonMises",
          values: big.vonMises,
          positions: big.surface.positions,
          trusted: new Uint8Array(big.vonMises.length).fill(1),
          singularities: [],
          extremes: [],
          deformation: null,
        }),
        displacement: big.displacement,
        view: "iso",
        width: 1200,
        height: 800,
      }),
    )
  })
})
