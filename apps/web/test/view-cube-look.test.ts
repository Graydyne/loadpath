import { describe, expect, it } from "vitest"
import { VIEWPORT_TOKENS } from "@loadpath/viewport"
import { contrast, CUBE_FACES, CUBE_SHADE, shaded } from "../src/components/viewport/view-cube-look"

// The view cube was nearly invisible: flat slate faces on a slate viewport, the grid through it.
// It now sits in a well of its own with opaque, shaded faces; these numbers keep it readable.

describe("the view cube reads in both themes", () => {
  for (const theme of ["dark", "light"] as const) {
    const t = VIEWPORT_TOKENS[theme]
    const faces = CUBE_FACES.map((f) => shaded(t.cube, CUBE_SHADE[f]))

    it(`${theme}: its labels are legible on every face (4.5:1)`, () => {
      for (const face of faces) expect(contrast(t.cubeInk, face), face).toBeGreaterThanOrEqual(4.5)
    })

    it(`${theme}: its shape stands off its well (3:1, faces or outline)`, () => {
      const darkest = Math.min(...faces.map((f) => contrast(f, t.cubeWell)))
      expect(Math.max(darkest, contrast(t.cubeLine, t.cubeWell))).toBeGreaterThanOrEqual(3)
    })
  }

  it("is lit from above: the top is the lightest face, the bottom the darkest", () => {
    const shades = Object.values(CUBE_SHADE)
    expect(CUBE_SHADE.Top).toBe(Math.max(...shades))
    expect(CUBE_SHADE.Bottom).toBe(Math.min(...shades))
    expect(new Set(shades).size).toBeGreaterThan(2)
  })
})
