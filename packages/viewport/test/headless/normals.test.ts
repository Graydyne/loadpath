import { describe, expect, it } from "vitest"
import { prepareMesh } from "../../src/headless/mesh"

/*
 * Shading normals stay inside a CAD face. A flat face once averaged its boundary vertices with
 * the next face's (a fillet, a gentle bend under 30°), so its triangle fans were lit with bent
 * normals and showed bright wedges in setup renders (PROBLEMS.md P12).
 */

/** A flat 100 × 100 plate (face 1), fanned from one corner, and a 15° bend beside it (face 2). */
function plateAndBend() {
  const drop = 20 * Math.tan((15 * Math.PI) / 180)
  const positions = Float32Array.from([
    // plate: fan centre at (0, 0), rim along x = 100 shared with the bend
    0,
    0,
    0,
    100,
    0,
    0,
    100,
    50,
    0,
    100,
    100,
    0,
    0,
    100,
    0,
    // bend: the same rim vertices again (a CAD tessellation duplicates them), then the far edge
    100,
    0,
    0,
    100,
    50,
    0,
    100,
    100,
    0,
    120,
    0,
    -drop,
    120,
    50,
    -drop,
    120,
    100,
    -drop,
  ])
  const indices = Uint32Array.from([
    0, 1, 2, 0, 2, 3, 0, 3, 4, 5, 8, 9, 5, 9, 6, 6, 9, 10, 6, 10, 7,
  ])
  const faceIds = Uint32Array.from([1, 1, 1, 2, 2, 2, 2])
  return { positions, indices, faceIds }
}

describe("shading normals", () => {
  it("are the face normal at every corner of a flat face beside a gentle bend", () => {
    const { positions, indices, faceIds } = plateAndBend()
    const mesh = prepareMesh(positions, indices, faceIds, undefined, 0)
    for (let t = 0; t < 3; t++)
      for (let k = 0; k < 3; k++) {
        const n = [0, 1, 2].map((c) => mesh.cornerNormals[t * 9 + k * 3 + c] ?? 0)
        expect(n.map((x) => Math.abs(x))).toEqual([
          expect.closeTo(0, 6),
          expect.closeTo(0, 6),
          expect.closeTo(1, 6),
        ])
      }
  })

  it("still smooth across triangles of one curved face", () => {
    const { positions, indices, faceIds } = plateAndBend()
    // One face for everything: the rim corners blend the plate and the bend.
    const mesh = prepareMesh(positions, indices, faceIds.fill(1), undefined, 0)
    // The first triangle's second corner, its z: 3 numbers a corner, 9 a triangle.
    const z = Math.abs(mesh.cornerNormals[1 * 3 + 2] ?? 0)
    expect(z).toBeLessThan(0.9999)
  })
})
