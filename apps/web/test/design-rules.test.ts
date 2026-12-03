import { describe, expect, it } from "vitest"
import {
  chroma,
  contrastRatio,
  decimalsOf,
  gradientStops,
  nearestToken,
  over,
  parseColor,
  commandIdIn,
  isPropertySheet,
} from "../src/gallery/design-rules"

// The DOM walk runs in the browser (scripts/states.mjs); the arithmetic it relies on is here.
describe("design-rule helpers", () => {
  it("find command ids in visible text, but not file names or numbers", () => {
    expect(commandIdIn("support.add")).toBe("support.add")
    expect(commandIdIn("Claude ran results.probe")).toBe("results.probe")
    expect(commandIdIn("l-bracket.step")).toBeNull()
    expect(commandIdIn("adding a fixture on hole1, 1.44 of 2")).toBeNull()
    // Geometry and set names share the dotted shape; only real command ids count.
    expect(commandIdIn("Fixed on holes.mount[*]")).toBeNull()
    expect(commandIdIn("Force 500 N on face.top, −Z")).toBeNull()
  })
  it("parse the colours Chrome reports", () => {
    expect(parseColor("rgb(10, 20, 30)")).toEqual([10, 20, 30, 1])
    expect(parseColor("rgba(10, 20, 30, 0.5)")).toEqual([10, 20, 30, 0.5])
    expect(parseColor("color(srgb 1 0 0 / 0.5)")).toEqual([255, 0, 0, 0.5])
    expect(parseColor("transparent")).toBeNull()
  })

  it("measure WCAG contrast, with translucent text composited first", () => {
    expect(contrastRatio([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 0)
    const half = over([255, 255, 255, 0.5], [0, 0, 0, 1])
    expect(contrastRatio(half, [0, 0, 0, 1])).toBeLessThan(6)
  })

  it("read gradient stops, so clipped text is judged by its dimmest ink", () => {
    expect(
      gradientStops("linear-gradient(90deg, rgb(1, 2, 3) 25%, rgba(4, 5, 6, 0.5) 50%)"),
    ).toEqual([
      [1, 2, 3, 1],
      [4, 5, 6, 0.5],
    ])
  })

  it("tell an accent from a grey, and name its token", () => {
    expect(chroma([128, 128, 130, 1])).toBeLessThan(0.05)
    const tokens = new Map([["fail", [229, 72, 77, 1] as const]])
    expect(nearestToken([230, 70, 80, 1], tokens)).toBe("fail")
    expect(nearestToken([40, 200, 90, 1], tokens)).toBeNull()
  })

  it("count the decimals a number label shows", () => {
    expect(["50.98", "5.10", "0.01"].map(decimalsOf)).toEqual([2, 2, 2])
    expect(decimalsOf("0.007697")).toBe(6)
    expect(decimalsOf("1,234")).toBe(0)
    expect(decimalsOf("51.0 MPa")).toBe(1)
    expect(decimalsOf("Fixed-1")).toBeNull()
  })
})

describe("isPropertySheet", () => {
  it("is a labelled two-column table of different quantities", () => {
    expect(
      isPropertySheet([
        ["Young's modulus", "68.9 GPa"],
        ["Poisson's ratio", "0.33"],
        ["Yield strength", "276 MPa"],
      ]),
    ).toBe(true)
  })
  it("is not a list of like values", () => {
    expect(isPropertySheet([["Force-1", "500 N", "−Z"]])).toBe(false)
    expect(isPropertySheet([["1", "2.5"]])).toBe(false)
  })
})
