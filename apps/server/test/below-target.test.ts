import { describe, expect, it } from "vitest"
import { belowTargetShare, type TetMesh } from "../src/pipeline/below-target.ts"

/*
 * results.summary's peaks.safetyFactor.belowTarget: the share of the part's trusted volume below
 * the safety-factor target. Two unit tetrahedra side by side, one twice the volume of the other.
 */

const corners = (
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
) => [a, b, c, d]

// Element 0: nodes 0–3, volume 1/6. Element 1: nodes 4–7, the same tet doubled along x: 2/6.
const mesh: TetMesh = {
  nodes: Float64Array.from(
    [
      ...corners([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]),
      ...corners([5, 0, 0], [7, 0, 0], [5, 1, 0], [5, 0, 1]),
    ].flat(),
  ),
  // The six midside nodes of each element repeat a corner: only the corners are read.
  elements: Uint32Array.of(0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 4, 5, 6, 7, 4, 4, 4, 4, 4, 4),
}
const trustedAll = new Uint8Array(8).fill(1)

describe("the share of the volume below the target", () => {
  it("weighs each element by its volume", () => {
    const sf = [1.2, 1.2, 1.2, 1.2, 3, 3, 3, 3]
    expect(belowTargetShare(mesh, sf, trustedAll, 2)).toBeCloseTo(1 / 3, 9)
    const swapped = [3, 3, 3, 3, 1.2, 1.2, 1.2, 1.2]
    expect(belowTargetShare(mesh, swapped, trustedAll, 2)).toBeCloseTo(2 / 3, 9)
  })

  it("reads an element by the mean of its corners", () => {
    expect(belowTargetShare(mesh, [1, 1, 1, 5.1, 3, 3, 3, 3], trustedAll, 2)).toBe(0)
    expect(belowTargetShare(mesh, [1, 1, 1, 4.9, 3, 3, 3, 3], trustedAll, 2)).toBeCloseTo(1 / 3, 9)
  })

  it("leaves excluded singular regions out of both the share and the whole", () => {
    const trusted = Uint8Array.of(1, 1, 1, 0, 1, 1, 1, 1)
    expect(belowTargetShare(mesh, [0.1, 0.1, 0.1, 0.1, 1.5, 1.5, 1.5, 1.5], trusted, 2)).toBe(1)
  })

  it("is zero, not a division by zero, when nothing is trusted", () => {
    expect(
      belowTargetShare(
        mesh,
        Array.from({ length: 8 }, () => 0.5),
        new Uint8Array(8),
        2,
      ),
    ).toBe(0)
  })
})
