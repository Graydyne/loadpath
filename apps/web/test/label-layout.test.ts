import { describe, expect, it } from "vitest"
import { labelRect, placeLabels } from "../src/lib/label-layout"

// The Max sat under "Singular 2" when the two spots were close on screen.
const view = { width: 800, height: 600 }
const label = (x: number, y: number) => ({ x, y, w: 120, h: 24, visible: true })

describe("placeLabels", () => {
  it("puts a lone label up and to the right", () => {
    expect(placeLabels([label(400, 300)], view)).toEqual([{ x: "e", y: "n" }])
  })

  it("moves a later label off an earlier one, so no two labels overlap", () => {
    const labels = [label(400, 300), label(410, 305)]
    const sides = placeLabels(labels, view)
    expect(sides[1]).not.toEqual(sides[0])
    const [a, b] = labels.map((l, i) => labelRect(l, sides[i] ?? { x: "e", y: "n" }))
    expect(a && b && (a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t)).toBe(true)
  })

  it("keeps a label inside the viewport near its right edge", () => {
    expect(placeLabels([label(780, 300)], view)).toEqual([{ x: "w", y: "n" }])
  })
})
