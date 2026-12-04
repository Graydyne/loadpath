import { describe, expect, it } from "vitest"
import { createPartMaterial, FaceState, setPartDisplay } from "@loadpath/viewport/three"
import {
  faceStateOf,
  floorBelow,
  glyphAnchors,
  type DrawnSurface,
} from "../src/components/viewport/scene-data"
import type { FaceId } from "@loadpath/contracts"

// Audit 2026-12-03 #4: the ground grid crossed the top of the plate. It sat 0.05 mm under the
// undeformed part, and the deformed result sags below that, through the grid.
describe("floorBelow", () => {
  // A 100 mm cantilever tip at z = 0 that the result pulls 20 mm down (scale 1).
  const positions = Float32Array.of(0, 0, 0, 100, 0, 0, 100, 0, 10)
  const displacement = Float32Array.of(0, 0, 0, 0, 0, -20, 0, 0, -20)

  it("lies under every point of the shape as drawn, deformed or not", () => {
    for (const deform of [0, 0.5, 1, 3]) {
      const floor = floorBelow(positions, displacement, deform, 100)
      for (let i = 0; i < positions.length; i += 3) {
        const z = (positions[i + 2] ?? 0) + deform * (displacement[i + 2] ?? 0)
        expect(floor).toBeLessThan(z)
      }
    }
  })

  it("keeps a gap that scales with the part, not a fixed hundredth of a millimetre", () => {
    expect(floorBelow(positions, null, 0, 1000)).toBeLessThanOrEqual(-1)
  })
})

// Audit #15: hovering in probe mode tinted the whole face, washing out the colour being probed.
describe("faceStateOf", () => {
  const sets = {
    agent: new Set<FaceId>(["f1" as FaceId]),
    selected: new Set<FaceId>(["f2" as FaceId]),
    preview: new Set<FaceId>(["f3" as FaceId]),
    hover: "f4" as FaceId,
  }
  it("tints hovered, previewed and selected faces while setting up", () => {
    const at = faceStateOf(sets, false)
    expect(["f1", "f2", "f3", "f4", "f5"].map((f) => at(f as FaceId))).toEqual([
      FaceState.agent,
      FaceState.selected,
      FaceState.preview,
      FaceState.hover,
      FaceState.none,
    ])
  })
  it("never repaints a result contour, except where an agent is working", () => {
    const at = faceStateOf(sets, true)
    expect(["f1", "f2", "f3", "f4"].map((f) => at(f as FaceId))).toEqual([
      FaceState.agent,
      FaceState.none,
      FaceState.none,
      FaceState.none,
    ])
  })
})

/** A vertical bore (axis Z) of radius r from z = 0 to z = h, as one face of `n` quads. */
function bore(r: number, h: number, n = 48, x0 = 0): DrawnSurface {
  const pos: number[] = []
  const nor: number[] = []
  const idx: number[] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI
    const [c, s] = [Math.cos(a), Math.sin(a)]
    pos.push(x0 + r * c, r * s, 0, x0 + r * c, r * s, h)
    // A hole's surface faces its axis.
    nor.push(-c, -s, 0, -c, -s, 0)
  }
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [2 * i, 2 * i + 1, 2 * ((i + 1) % n), 2 * ((i + 1) % n) + 1]
    idx.push(a, c, b, b, c, d)
  }
  return {
    faceIds: ["f1" as FaceId],
    positions: Float32Array.from(pos),
    normals: Float32Array.from(nor),
    indices: Uint32Array.from(idx),
    triangleFace: new Uint32Array(idx.length / 3),
  }
}

/** A flat 100 × 40 face at z = 5 as a fine grid of triangles. */
function plate(): DrawnSurface {
  const pos: number[] = []
  const idx: number[] = []
  const [nx, ny] = [50, 20]
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) pos.push(i * 2, j * 2, 5)
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i
      idx.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1)
    }
  return {
    faceIds: ["f1" as FaceId],
    positions: Float32Array.from(pos),
    normals: Float32Array.from(pos.map((_, k) => (k % 3 === 2 ? 1 : 0))),
    indices: Uint32Array.from(idx),
    triangleFace: new Uint32Array(idx.length / 3),
  }
}

const all = (s: DrawnSurface) => [Array.from({ length: s.triangleFace.length }, (_, t) => t)]

/** Two surfaces as one, each its own face. */
function both(a: DrawnSurface, b: DrawnSurface): [DrawnSurface, number[][]] {
  const shift = a.positions.length / 3
  const s: DrawnSurface = {
    faceIds: ["f1" as FaceId, "f2" as FaceId],
    positions: Float32Array.from([...a.positions, ...b.positions]),
    normals: Float32Array.from([...(a.normals ?? []), ...(b.normals ?? [])]),
    indices: Uint32Array.from([...a.indices, ...[...b.indices].map((i) => i + shift)]),
    triangleFace: Uint32Array.from([...a.triangleFace, ...Array.from(b.triangleFace, () => 1)]),
  }
  const na = a.triangleFace.length
  return [s, [all(a)[0] ?? [], (all(b)[0] ?? []).map((t) => t + na)]]
}
const gap = (pts: readonly { at: readonly number[] }[]) => {
  let min = Infinity
  for (const a of pts)
    for (const b of pts)
      if (a !== b) min = Math.min(min, Math.hypot(...a.at.map((v, k) => v - (b.at[k] ?? 0))))
  return min
}

// Audit #16: a force on a hole drew six arrows bunched inside the bore, and fixture cones sat
// half-buried in it.
describe("glyphAnchors", () => {
  it("rings a hole at its rim, outside the bore, facing along the axis", () => {
    const s = bore(5, 10)
    const pts = glyphAnchors(s, all(s), { count: 6, spacing: 2 })
    expect(pts).toHaveLength(6)
    for (const p of pts) {
      expect(Math.hypot(p.at[0], p.at[1])).toBeGreaterThanOrEqual(5)
      expect(p.at[2]).toBeCloseTo(10, 5)
      expect(Math.abs(p.normal[2])).toBeCloseTo(1, 5)
    }
    // Evenly round the ring.
    expect(gap(pts)).toBeGreaterThan(5)
  })

  // A fixture on both mount holes drew one ring halfway between them: the fit ran over both.
  it("rings each hole of a set on its own", () => {
    const [s, faces] = both(bore(5, 10), bore(5, 10, 48, 60))
    const pts = glyphAnchors(s, faces, { count: 7, spacing: 2 })
    for (const p of pts) {
      const r = Math.min(Math.hypot(p.at[0], p.at[1]), Math.hypot(p.at[0] - 60, p.at[1]))
      expect(r).toBeGreaterThanOrEqual(5)
      expect(r).toBeLessThan(8)
    }
    expect(pts.some((p) => p.at[0] > 30)).toBe(true)
    expect(pts.some((p) => p.at[0] < 30)).toBe(true)
  })

  it("spreads anchors over a flat face and keeps them a glyph apart", () => {
    const s = plate()
    const pts = glyphAnchors(s, all(s), { count: 6, spacing: 30 })
    expect(pts.length).toBeGreaterThan(1)
    expect(gap(pts)).toBeGreaterThanOrEqual(30)
  })

  it("draws one glyph where the face is smaller than two", () => {
    const s = plate()
    expect(glyphAnchors(s, all(s), { count: 6, spacing: 500 })).toHaveLength(1)
  })
})

/** The shader's hatched branch: from the trust test to its closing brace. */
const hatched = (src: string) => {
  const from = src.indexOf(`vTrusted <= `)
  return src.slice(from, src.indexOf("}", from))
}

// Audit #17: the singular region was a flat grey band that read as missing geometry.
describe("the part shader's singular hatch", () => {
  const palette = {
    base: "#888",
    hover: "#888",
    selected: "#00f",
    agent: "#a0f",
    preview: "#0ff",
    meshLine: "#000",
    above: "#777",
  }
  // Audit #8: a stale result kept its full colour while the verdict said "out of date".
  it("fades the contour when the result is out of date", () => {
    const m = createPartMaterial(palette)
    setPartDisplay(m, { contour: true, bands: 0, meshLines: 0, stale: true })
    expect(m.uniforms.uStale.value).toBe(1)
    expect(m.fragmentShader).toMatch(/if \(uStale > 0\.5\)/)
  })
  it("draws lines over the contour colour, never a fill of the above-scale grey", () => {
    const branch = hatched(createPartMaterial(palette).fragmentShader)
    expect(branch).toContain("texture2D(uColormap")
    expect(branch).not.toMatch(/albedo = mix\(uAbove/)
  })
})
