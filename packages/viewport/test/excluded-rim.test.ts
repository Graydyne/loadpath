import { describe, expect, it } from "vitest"
import { buildSurfaceGeometry } from "../src/three/surface"
import { isHatched } from "../src/fields"
import { inflateSync } from "node:zlib"
import { renderImage } from "../src/headless/render"
import { plotModel } from "../src/plot"
import { sampleColormap, unit } from "../src/colormap"
import { decodePng } from "./headless/fixtures"

// Singular (hatched) regions once had a thin rim of the minimum colour around them: excluded
// vertices were a -1 sentinel, so fragments between an excluded and a trusted vertex interpolated
// below 0 and clamped to blue. These tests pin the fix at both renderers' boundaries.

const tri = {
  positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]),
  indices: new Uint32Array([0, 1, 2]),
  triangleFace: new Uint32Array([0]),
  faceIds: ["f0"],
}

describe("browser surface", () => {
  it("carries trust as its own attribute next to real scalar values", () => {
    const { geometry } = buildSurfaceGeometry(tri, {
      scalar: new Float32Array([0.6, 0.7, 1.4]),
      trusted: new Float32Array([1, 1, 0]),
    })
    expect(Array.from(geometry.getAttribute("trusted").array)).toEqual([1, 1, 0])
    expect(Math.min(...Array.from(geometry.getAttribute("scalar").array))).toBeGreaterThan(0)
  })

  it("hatches every fragment the excluded vertex touches and colours the rest above the minimum", () => {
    // The fragment rule (part-material.ts): hatched by isHatched(interpolated trust), else
    // the colormap at the interpolated scalar. Sample the triangle the way the rasteriser does.
    const scalar = [0.6, 0.7, 1.4]
    const trusted = [1, 1, 0]
    for (let i = 0; i <= 20; i++)
      for (let j = 0; i + j <= 20; j++) {
        const w = [i / 20, j / 20, 1 - (i + j) / 20]
        const lerp = (a: number[]) => w.reduce((acc, x, k) => acc + x * (a[k] ?? 0), 0)
        if (isHatched(lerp(trusted))) continue
        expect(lerp(scalar)).toBeGreaterThanOrEqual(0.6)
      }
  })
})

const minColourPixels = (values: number[], trusted: number[]) => {
  const img = renderImage({
    surface: { positions: tri.positions, indices: tri.indices },
    plot: plotModel({
      field: "vonMises",
      values: new Float32Array(values),
      positions: tri.positions,
      trusted: new Uint8Array(trusted),
      singularities: trusted.includes(0)
        ? [{ at: [0, 10, 0], name: "a sharp corner", stress: { first: 100, refined: 140 } }]
        : [],
      yieldStrength: null,
      targetSafetyFactor: null,
      extremes: [],
      deformation: null,
    }),
    view: "+Z",
    width: 320,
    height: 240,
  })
  const px = decodePng(img.png, (x) => new Uint8Array(inflateSync(x)))
  const [r = 0, g = 0, b = 0] = sampleColormap("rainbow", unit(0)).map((c) => c * 255)
  let n = 0
  for (let k = 0; k < px.pixels.length; k += 4) {
    const d =
      Math.abs((px.pixels[k] ?? 0) - r) +
      Math.abs((px.pixels[k + 1] ?? 0) - g) +
      Math.abs((px.pixels[k + 2] ?? 0) - b)
    if (d < 40) n++
  }
  return n
}

describe("headless renderer", () => {
  it("draws no minimum-colour pixel in a triangle with one excluded vertex", () => {
    // The excluded vertex holds its real value (a singular peak, far above the scale); the part
    // must add no minimum-colour pixel to what the reference (that vertex at the top of the
    // scale) shows. The trusted minimum vertex is blue in both.
    const reference = minColourPixels([55, 58, 58], [1, 1, 0])
    expect(minColourPixels([55, 58, 400], [1, 1, 0])).toBeLessThanOrEqual(reference)
  })
})
