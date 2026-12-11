import { describe, expect, it } from "vitest"
import { clipPlane, sectionCap } from "@loadpath/viewport"
import { nodalField, tetBox } from "../../../packages/viewport/test/volume-fixture"
import type { PlotField } from "../src/lib/plot"
import { sectionAnchor, sectionCallouts } from "../src/lib/section-probe"
import type { VolumeScene } from "../src/state/scene-loader"

// A probe on the cut face reads inside the wall, where no skin vertex is: σ = 100 + x + 2y.
const box = tetBox([0, 0, 0], [40, 20, 10], 2)
const sigma = (x: number, y: number) => 100 + x + 2 * y
const nodes = box.positions.length / 3
const volume: VolumeScene = {
  key: "run-1",
  positions: Float32Array.from(box.positions),
  elements: box.elements,
  vonMises: nodalField(box, sigma),
  vonMisesElement: nodalField(box, sigma),
  error: new Float32Array(nodes),
  displacement: new Float32Array(nodes * 3),
  displacementMagnitude: new Float32Array(nodes),
  safetyFactor: null,
  principal: null,
  trusted: new Uint8Array(nodes).fill(1),
  plasticStrain: null,
}
const field = {
  plot: "vonMises",
  unit: "MPa",
  model: {
    range: { min: 100, max: 180 },
    format: (v: number) => v.toFixed(1),
    formatValue: (v: number) => v.toFixed(2),
  },
} as unknown as PlotField

describe("a probe on a section's cut face", () => {
  it("reads the volume field at the clicked point, numbered after the skin's probes", () => {
    const plane = clipPlane({ normal: [0, 0, 1], through: [0, 0, 5] }, box.positions)
    const cap = sectionCap(box, plane)
    const [a, b, c] = [cap.indices[0] ?? 0, cap.indices[1] ?? 0, cap.indices[2] ?? 0]
    const anchor = sectionAnchor(cap.blend, [a, b, c], [0.2, 0.3, 0.5])
    expect(anchor.weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 9)
    const at = (k: number, i: number) => cap.positions[k * 3 + i] ?? 0
    const [x, y] = [0, 1].map((i) => 0.2 * at(a, i) + 0.3 * at(b, i) + 0.5 * at(c, i))
    const [callout] = sectionCallouts(
      [{ id: 7, volumeKey: "run-1", ...anchor }],
      field,
      volume,
      plane,
      2,
    )
    expect(callout?.label).toBe("Probe 3")
    expect(callout?.at[2]).toBeCloseTo(5, 4)
    expect(callout?.text).toBe(`${sigma(x ?? 0, y ?? 0).toFixed(2)} MPa`)
  })

  it("is not shown once the plane moves off it, or for another run", () => {
    const plane = clipPlane({ normal: "+Z", at: 5 }, box.positions)
    const cap = sectionCap(box, plane)
    const anchor = sectionAnchor(cap.blend, [0, 1, 2], [1, 0, 0])
    const moved = clipPlane({ normal: "+Z", at: 6 }, box.positions)
    expect(
      sectionCallouts([{ id: 1, volumeKey: "run-1", ...anchor }], field, volume, moved, 0),
    ).toEqual([])
    expect(
      sectionCallouts([{ id: 1, volumeKey: "run-0", ...anchor }], field, volume, plane, 0),
    ).toEqual([])
  })
})
