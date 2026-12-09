import { FaceIdSchema } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import {
  faceOutlines,
  surfaceFromPacked,
  trianglesByFace,
} from "../src/components/viewport/scene-data"

/** A unit square split into two faces (f7 left triangle, f9 right), vertices shared. */
const square = () =>
  surfaceFromPacked({
    positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
    indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
    faceTags: Uint32Array.of(7, 9),
  })

describe("surfaceFromPacked", () => {
  it("turns gmsh face tags into the snapshot's face ids, one slot per face", () => {
    const s = square()
    expect(s.faceIds).toEqual(["f7", "f9"])
    expect([...s.triangleFace]).toEqual([0, 1])
    expect(trianglesByFace(s).get("f9" as never)).toEqual([1])
  })
})

describe("faceOutlines", () => {
  it("draws every face boundary, including the edge two faces share", () => {
    // Each triangle is its own face: 3 boundary edges each.
    expect(faceOutlines(square())).toHaveLength(6)
  })

  it("leaves out edges inside a face", () => {
    const one = surfaceFromPacked({
      positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
      indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
      faceTags: Uint32Array.of(4, 4),
    })
    expect(faceOutlines(one)).toHaveLength(4)
  })

  it("outlines only the faces asked for: a hovered body's", () => {
    const s = square()
    const f9 = faceOutlines(s, new Set([FaceIdSchema.make("f9")]))
    expect(f9).toHaveLength(3)
    // The right triangle (0,0)–(1,1)–(0,1): every point of its outline has y ≥ x.
    for (const seg of f9)
      for (let i = 0; i < 6; i += 3) expect(seg[i + 1]).toBeGreaterThanOrEqual(seg[i] ?? 0)
    expect(faceOutlines(s, new Set())).toEqual([])
  })
})
