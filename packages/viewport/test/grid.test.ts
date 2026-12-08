import { describe, expect, it } from "vitest"
import {
  fadeAlpha,
  floorBelow,
  GRID_WIDTH_CSS,
  gridAt,
  gridExtent,
  gridFade,
  gridInk,
  gridLevels,
  gridStep,
  groundGrid,
  type GridView,
} from "../src/grid"

/*
 * The ground grid both renderers draw (after SolidCraft's grid). It was drawn at a fixed 5/25 mm
 * spacing, nearly invisible, with its far edge cut across the picture.
 */

describe("gridStep", () => {
  it("steps by 1, 2 and 5 times a power of ten near a tenth of the half height", () => {
    expect(gridStep(1000)).toEqual({ minor: 100, major: 500 })
    expect(gridStep(300)).toEqual({ minor: 20, major: 100 })
    expect(gridStep(600)).toEqual({ minor: 50, major: 250 })
    expect(gridStep(10)).toEqual({ minor: 1, major: 5 })
  })

  it("still has a step for a view with no height", () => {
    const { minor, major } = gridStep(0)
    expect(minor).toBeGreaterThan(0)
    expect(major).toBe(minor * 5)
  })
})

describe("gridExtent", () => {
  it("reaches as far as the view is wide face on, and farther at a slant", () => {
    const { major } = gridStep(40)
    const flat = gridExtent(40, major, 1)
    expect(flat).toBe(Math.ceil((40 * 3) / major) * major)
    expect(gridExtent(40, major, 0.5)).toBeGreaterThan(flat)
    expect(Number.isFinite(gridExtent(40, major, 0))).toBe(true)
  })
})

const fadeEnd = (slant: number) => gridFade(50, slant, Infinity).end

describe("gridFade", () => {
  it("is whole in the middle of the view and gone before the grid's own edge", () => {
    for (const slant of [1, 0.6, 0.3, 0.05]) {
      const ext = gridExtent(50, gridStep(50).major, slant)
      const fade = gridFade(50, slant, ext)
      expect(fadeAlpha(fade, 0)).toBe(1)
      expect(fadeAlpha(fade, 50 * 0.5)).toBe(1)
      expect(fade.end).toBeLessThanOrEqual(ext)
      expect(fadeAlpha(fade, ext)).toBe(0)
    }
  })

  it("fades farther out when the plane is seen at a slant", () => {
    expect(fadeEnd(0.4)).toBeGreaterThan(fadeEnd(1))
  })
})

/** How strongly the grid inks a point at x on one axis, for 1 mm pixels. */
const ink = (halfHeight: number, x: number) =>
  gridInk(gridLevels(halfHeight), x, 0.05, { minor: 1, major: 1.5 }).alpha

describe("gridLevels", () => {
  it("draws one level away from a spacing switch", () => {
    expect(gridLevels(140)).toEqual([{ step: 10, share: 1, own: 1 }])
  })

  it("cross-fades the outgoing and incoming levels near a switch, shares adding to 1", () => {
    // The switch from 10 to 20 mm is at a half height of 200.
    const levels = gridLevels(200)
    expect(levels.map((l) => l.step)).toEqual([10, 20])
    expect(levels.reduce((a, l) => a + l.share, 0)).toBeCloseTo(1, 9)
  })

  it("fades a line in and out smoothly as the view zooms, never popping", () => {
    // A line of the finer level only (10 mm, not on the 20 mm lattice), zooming out through
    // the switch to 20 mm: its strength falls without a jump.
    let last = ink(150, 10)
    for (let h = 150; h <= 260; h += 0.5) {
      const now = ink(h, 10)
      expect(Math.abs(now - last), `half height ${h}`).toBeLessThan(0.05)
      last = now
    }
    expect(ink(150, 10)).toBeGreaterThan(0.9)
    expect(ink(260, 10)).toBe(0)
  })

  it("keeps the lines two levels share at full strength through a 2 to 5 switch", () => {
    // 2 → 5 mm switches at a half height of 50; every 10 mm line is in both.
    for (let h = 40; h <= 62; h += 1) expect(ink(h, 10), `half height ${h}`).toBeGreaterThan(0.9)
  })
})

const view = (over: Partial<GridView> = {}): GridView => ({
  halfHeight: 50,
  target: [0, 0, 20],
  toward: [0, 0, 1],
  floor: 0,
  ...over,
})

describe("groundGrid", () => {
  it("centres the fade where the view's axis meets the floor", () => {
    const t = Math.SQRT1_2
    const frame = groundGrid(view({ toward: [t, 0, t] }))
    // Looking down at 45° from +X, the axis through (0, 0, 20) meets z = 0 at x = −20.
    expect(frame.centre[0]).toBeCloseTo(-20, 9)
    expect(frame.centre[1]).toBeCloseTo(0, 9)
  })

  it("inks lines at multiples of the step, faded out by the grid's edge", () => {
    const frame = groundGrid(view())
    const px = 0.1
    const w = GRID_WIDTH_CSS
    expect(gridAt(frame, 10, 3, px, px, w).alpha).toBeGreaterThan(0.5)
    expect(gridAt(frame, 5, 3, px, px, w).alpha).toBe(0)
    expect(gridAt(frame, frame.extent, 0, px, px, w).alpha).toBe(0)
  })

  it("draws the major lines at full width and the minor ones thinner", () => {
    // Half height 140: one level, minor every 10 mm, major every 50; pixels 0.1 mm wide.
    const frame = groundGrid({ ...view(), halfHeight: 140 })
    expect(frame.levels).toEqual([{ step: 10, share: 1, own: 1 }])
    const major = gridAt(frame, 50, 3, 0.1, 0.1, GRID_WIDTH_CSS)
    const minor = gridAt(frame, 10, 3, 0.1, 0.1, GRID_WIDTH_CSS)
    expect(major.major).toBe(1)
    expect(minor.major).toBe(0)
    expect(major.alpha).toBeGreaterThan(minor.alpha)
  })
})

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
