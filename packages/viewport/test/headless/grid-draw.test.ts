import { describe, expect, it } from "vitest"
import { groundGrid } from "../../src/grid"
import { viewBasis } from "../../src/headless/camera"
import { drawGrid, gridViewOfProjection } from "../../src/headless/grid"
import { RgbImage } from "../../src/headless/image"

/* The headless picture draws the ground grid: inked near the middle, faded out before its edge. */

const [W, H] = [300, 200]
const MINOR = [255, 255, 255] as const
const inkIn = (img: RgbImage, x0: number, y0: number, x1: number, y1: number) => {
  let n = 0
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) if ((img.data[(y * W + x) * 3] ?? 0) > 0) n++
  return n / ((x1 - x0) * (y1 - y0))
}

describe("drawGrid", () => {
  it("inks lines across the middle of a top view and leaves gaps between them", () => {
    const p = { basis: viewBasis("+Z"), scale: 2, offsetX: W / 2, offsetY: H / 2 }
    const img = new RgbImage(W, H)
    drawGrid(
      img,
      p,
      groundGrid(gridViewOfProjection(p, W, H, 0)),
      { minor: MINOR, major: MINOR },
      1,
    )
    const middle = inkIn(img, 100, 50, 200, 150)
    expect(middle).toBeGreaterThan(0.05)
    expect(middle).toBeLessThan(0.6)
  })

  it("fades out toward the far side of a slanted view instead of ending at an edge", () => {
    const p = { basis: viewBasis("iso"), scale: 4, offsetX: W / 2, offsetY: H / 2 }
    const img = new RgbImage(W, H)
    const frame = groundGrid(gridViewOfProjection(p, W, H, -10))
    drawGrid(img, p, frame, { minor: MINOR, major: MINOR }, 1)
    const sum = (x0: number, y0: number, x1: number, y1: number) => {
      let s = 0
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) s += img.data[(y * W + x) * 3] ?? 0
      return s
    }
    expect(sum(120, 80, 180, 120)).toBeGreaterThan(sum(0, 0, 60, 40))
  })

  it("draws nothing for a plane seen edge on", () => {
    const p = { basis: viewBasis("-Y"), scale: 2, offsetX: W / 2, offsetY: H / 2 }
    const img = new RgbImage(W, H)
    drawGrid(
      img,
      p,
      groundGrid(gridViewOfProjection(p, W, H, 0)),
      { minor: MINOR, major: MINOR },
      1,
    )
    expect(inkIn(img, 0, 0, W, H)).toBe(0)
  })
})
