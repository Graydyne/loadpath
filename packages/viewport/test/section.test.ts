import { describe, expect, it } from "vitest"
import {
  blendField,
  clipPlane,
  clipSurface,
  clipUniform,
  movePlane,
  removedBy,
  sectionCap,
  sectionCaption,
  sideOf,
} from "../src/section"
import { nodalField, tetBox } from "./volume-fixture"

/*
 * The section plane, the cut face and the clipped surface: one module both renderers read, so a
 * section looks the same in the app and in a rendered picture.
 */

const area = (positions: Float32Array, indices: Uint32Array) => {
  let total = 0
  const p = (i: number, c: number) => positions[i * 3 + c] ?? 0
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] ?? 0, indices[t + 1] ?? 0, indices[t + 2] ?? 0]
    const u = [p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2)]
    const v = [p(c, 0) - p(a, 0), p(c, 1) - p(a, 1), p(c, 2) - p(a, 2)]
    total +=
      Math.hypot(
        (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
        (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
        (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
      ) / 2
  }
  return total
}

describe("the section plane", () => {
  const box = tetBox([0, 0, 0], [40, 20, 10], 2)

  it("sits in the middle of the part along its axis unless placed", () => {
    expect(clipPlane({ normal: "+Z" }, box.positions).point[2]).toBe(5)
    expect(clipPlane({ normal: "-X", at: 12 }, box.positions).point[0]).toBe(12)
    expect(clipPlane({ normal: "-X", at: 12 }, box.positions).offset).toBe(-12)
  })

  it("passes through a given point with any normal, and puts that point on the plane", () => {
    const through = [30, 4, 7] as const
    const n = [1, 1, 0] as const
    const plane = clipPlane({ normal: n, through }, box.positions)
    expect(Math.hypot(...plane.normal)).toBeCloseTo(1, 12)
    expect(sideOf(plane, ...through)).toBeCloseTo(0, 9)
    // The side the vector points to is removed.
    expect(removedBy(plane, [31, 5, 7])).toBe(true)
    expect(removedBy(plane, [29, 3, 7])).toBe(false)
  })

  it("cuts through the middle of the part along a vector normal when not placed", () => {
    const plane = clipPlane({ normal: [0, 1, 1] }, box.positions)
    // The box spans dot(n, p) from 0 to (20 + 10) / √2: the plane sits halfway.
    expect(plane.offset).toBeCloseTo(15 / Math.SQRT2, 6)
  })

  it("moves along its normal from the panel's slider, keeping an axis an axis", () => {
    const axis = clipPlane({ normal: "-Y", at: 4 }, box.positions)
    expect(movePlane(axis, -9)).toEqual({ normal: "-Y", at: 9 })
    const tilted = clipPlane({ normal: [1, 0, 1], through: [10, 10, 2] }, box.positions)
    const moved = clipPlane(movePlane(tilted, tilted.offset + 2), box.positions)
    expect(moved.offset).toBeCloseTo(tilted.offset + 2, 9)
    expect(moved.normal).toEqual(tilted.normal)
  })

  it("removes the side its normal points to", () => {
    const up = clipPlane({ normal: "+Z", at: 5 }, box.positions)
    expect(removedBy(up, [0, 0, 6])).toBe(true)
    expect(removedBy(up, [0, 0, 4])).toBe(false)
    const down = clipPlane({ normal: "-Z", at: 5 }, box.positions)
    expect(removedBy(down, [0, 0, 6])).toBe(false)
  })

  it("is the same test in the app's shader uniform as here", () => {
    for (const normal of ["+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const) {
      const plane = clipPlane({ normal, at: 3.5 }, box.positions)
      const [nx, ny, nz, d] = clipUniform(plane)
      for (const p of [
        [1, 2, 3],
        [7, -4, 9],
        [3.5, 3.5, 3.5],
        [-2, 8, 0.5],
      ] as const)
        expect(nx * p[0] + ny * p[1] + nz * p[2] - d).toBeCloseTo(
          sideOf(plane, p[0], p[1], p[2]),
          12,
        )
    }
  })

  it("is named in words, with the shared number format", () => {
    expect(sectionCaption(clipPlane({ normal: "+Y", at: 12.5 }, box.positions))).toBe(
      "Section at y = 12.5 mm",
    )
    const weakest = { normal: "+Y", through: [1, 2, 3], label: "the weakest spot" } as const
    expect(sectionCaption(clipPlane(weakest, box.positions))).toBe(
      "Section through the weakest spot, across y",
    )
    expect(
      sectionCaption(clipPlane({ normal: [0, 1, 1], through: [1, 2.5, 3] }, box.positions)),
    ).toBe("Section through (1, 2.5, 3) mm")
  })
})

// σ(x, y) = 100 + x² / 4: the cut face's values follow it inside, where no surface vertex is.
const quadraticField = (x: number, y: number) => 100 + (x * x) / 4 + y

describe("the cut face", () => {
  const box = tetBox([0, 0, 0], [40, 20, 10], 3)

  it("fills the whole cross-section, facing the removed side", () => {
    const cap = sectionCap(box, clipPlane({ normal: "+Z", at: 4 }, box.positions))
    expect(area(cap.positions, cap.indices)).toBeCloseTo(40 * 20, 6)
    for (let i = 2; i < cap.positions.length; i += 3) expect(cap.positions[i]).toBeCloseTo(4, 5)
    // Every triangle faces +Z.
    const p = (i: number, c: number) => cap.positions[i * 3 + c] ?? 0
    for (let t = 0; t < cap.indices.length; t += 3) {
      const [a, b, c] = [cap.indices[t] ?? 0, cap.indices[t + 1] ?? 0, cap.indices[t + 2] ?? 0]
      const nz =
        (p(b, 0) - p(a, 0)) * (p(c, 1) - p(a, 1)) - (p(b, 1) - p(a, 1)) * (p(c, 0) - p(a, 0))
      expect(nz).toBeGreaterThanOrEqual(0)
    }
  })

  it("carries the volume field, not the surface's: a quadratic field is read through mid-edge nodes", () => {
    const cap = sectionCap(box, clipPlane({ normal: "-X", at: 21 }, box.positions))
    const values = blendField(cap.blend, nodalField(box, quadraticField))
    expect(values.length).toBe(cap.positions.length / 3)
    // The same cut through a field known only at the corners (mid-edge nodes their corners'
    // mean): what a cut through corner values alone would show.
    const linear = nodalField(box, quadraticField)
    for (let e = 0; e < box.elements.length / 10; e++) {
      const n = (k: number) => box.elements[e * 10 + k] ?? 0
      const pairs = [
        [4, 0, 1],
        [5, 1, 2],
        [6, 2, 0],
        [7, 0, 3],
        [8, 1, 3],
        [9, 2, 3],
      ] as const
      for (const [m, a, b] of pairs) linear[n(m)] = ((linear[n(a)] ?? 0) + (linear[n(b)] ?? 0)) / 2
    }
    const cornersOnly = blendField(cap.blend, linear)
    const error = (v: Float32Array) => {
      let sum = 0
      for (let i = 0; i < v.length; i++)
        sum += Math.abs(
          (v[i] ?? 0) - quadraticField(cap.positions[i * 3] ?? 0, cap.positions[i * 3 + 1] ?? 0),
        )
      return sum / v.length
    }
    expect(error(values)).toBeLessThan(error(cornersOnly) / 2)
  })

  it("fills a tilted cut too: the cross-section of a box cut on a diagonal plane", () => {
    // The plane x + z = 25 through a 40 × 20 × 10 box: a 10√2 × 20 rectangle.
    const plane = clipPlane({ normal: [1, 0, 1], through: [20, 10, 5] }, box.positions)
    const cap = sectionCap(box, plane)
    expect(area(cap.positions, cap.indices)).toBeCloseTo(10 * Math.SQRT2 * 20, 4)
    for (let i = 0; i < cap.positions.length; i += 3)
      expect((cap.positions[i] ?? 0) + (cap.positions[i + 2] ?? 0)).toBeCloseTo(25, 4)
    const p = (i: number, c: number) => cap.positions[i * 3 + c] ?? 0
    for (let t = 0; t < cap.indices.length; t += 3) {
      const [a, b, c] = [cap.indices[t] ?? 0, cap.indices[t + 1] ?? 0, cap.indices[t + 2] ?? 0]
      const u = [p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2)]
      const v = [p(c, 0) - p(a, 0), p(c, 1) - p(a, 1), p(c, 2) - p(a, 2)]
      const nx = (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0)
      const nz = (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0)
      // Faces the removed side, (1, 0, 1).
      expect(nx + nz).toBeGreaterThanOrEqual(-1e-9)
    }
  })

  it("is empty when the plane misses the part", () => {
    const cap = sectionCap(box, clipPlane({ normal: "+Z", at: 50 }, box.positions))
    expect(cap.indices.length).toBe(0)
  })
})

const pointKey = (a: number[]) => a.map((v) => v.toFixed(5)).join(",")

describe("the clipped surface", () => {
  // Two triangles of a square in the XZ plane, wound toward -Y.
  const surface = {
    positions: Float32Array.of(0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 10),
    indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
    faceIds: Uint32Array.of(7, 7),
  }

  it("keeps the source vertices where they were, so callouts still point at them", () => {
    const clipped = clipSurface(surface, clipPlane({ normal: "+Z", at: 4 }, surface.positions))
    expect([...clipped.positions.subarray(0, 12)]).toEqual([...surface.positions])
    expect(clipped.sourceCount).toBe(4)
  })

  it("cuts across triangles on the plane, keeps their winding and their face", () => {
    const clipped = clipSurface(surface, clipPlane({ normal: "+Z", at: 4 }, surface.positions))
    expect(area(clipped.positions, clipped.indices)).toBeCloseTo(40, 6)
    expect([...(clipped.faceIds ?? [])].every((f) => f === 7)).toBe(true)
    const p = (i: number, c: number) => clipped.positions[i * 3 + c] ?? 0
    for (let t = 0; t < clipped.indices.length; t += 3) {
      const [a, b, c] = [
        clipped.indices[t] ?? 0,
        clipped.indices[t + 1] ?? 0,
        clipped.indices[t + 2] ?? 0,
      ]
      expect(p(a, 2)).toBeLessThanOrEqual(4 + 1e-6)
      // Same winding as the source: the normal's y stays negative.
      const ny =
        (p(b, 2) - p(a, 2)) * (p(c, 0) - p(a, 0)) - (p(b, 0) - p(a, 0)) * (p(c, 2) - p(a, 2))
      expect(ny).toBeLessThanOrEqual(1e-9)
    }
  })

  it("puts cut vertices exactly where the cut face's edges are", () => {
    const box = tetBox([0, 0, 0], [10, 10, 10], 1)
    const plane = clipPlane({ normal: "+Z", at: 3 }, box.positions)
    const cap = sectionCap(box, plane)
    // The box's own skin as linear triangles of its tets' outer faces, clipped the same way.
    const clipped = clipSurface(
      { positions: box.positions, indices: Uint32Array.of(0, 1, 5, 0, 5, 4) },
      plane,
    )
    const made = [...clipped.positions.subarray(clipped.sourceCount * 3)]
    const capPoints = new Set<string>()
    for (let i = 0; i < cap.positions.length; i += 3)
      capPoints.add(pointKey([...cap.positions.subarray(i, i + 3)]))
    for (let i = 0; i < made.length; i += 3)
      expect(capPoints.has(pointKey(made.slice(i, i + 3)))).toBe(true)
  })
})
