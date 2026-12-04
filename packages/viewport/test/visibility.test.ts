import { describe, expect, it } from "vitest"
import { hiddenFrom, type V3 } from "../src/index"
import { viewBasis } from "../src/headless/camera"

/*
 * An L bracket as two boxes: the base (60 x 40 x 5) and the upright along its front edge
 * (60 x 5 x 30). The app's callouts once drew a leader to the underside of the base through the
 * upright, because their only visibility test was the camera's depth range.
 */

const box = (min: V3, max: V3, positions: number[], indices: number[]) => {
  const o = positions.length / 3
  for (let i = 0; i < 8; i++)
    positions.push(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2])
  // Two triangles per side; winding does not matter to the test.
  const quads = [
    [0, 1, 3, 2],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 3, 7, 5],
  ]
  for (const [a = 0, b = 0, c = 0, d = 0] of quads)
    indices.push(o + a, o + b, o + c, o + a, o + c, o + d)
}

const positions: number[] = []
const indices: number[] = []
box([0, 0, 0], [60, 40, 5], positions, indices)
box([0, 0, 0], [60, 5, 30], positions, indices)
const bracket = { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }

const iso = viewBasis("iso").toward
const bottom = viewBasis("-Z").toward

describe("hiddenFrom", () => {
  it("hides a point under the base from the iso view, and shows it from below", () => {
    const under: V3 = [15.29, 19.3, 0]
    expect(hiddenFrom(bracket, under, iso)).toBe(true)
    expect(hiddenFrom(bracket, under, bottom)).toBe(false)
  })

  it("hides the top of the base just behind the upright, not the far end of it", () => {
    expect(hiddenFrom(bracket, [15, 20, 5], iso)).toBe(true)
    expect(hiddenFrom(bracket, [15, 35, 5], iso)).toBe(false)
  })

  it("shows a point on the front of the upright", () => {
    expect(hiddenFrom(bracket, [34.6, 0, 15.4], iso)).toBe(false)
  })
})
