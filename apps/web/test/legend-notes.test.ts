import { plotModel } from "@loadpath/viewport"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Legend } from "../src/components/viewport/Legend"

/*
 * "Hatched: sharp corner, excluded from max (114.7)" ran past the legend's right edge. The note
 * is short, and a long value wraps inside the panel instead of overflowing it.
 */

const hatched = (peak: number) =>
  plotModel({
    field: "vonMises",
    values: Float32Array.of(6.1, 96.2, peak),
    positions: new Float32Array(9),
    trusted: Uint8Array.of(1, 1, 0),
    singularities: [
      {
        at: [0, 0, 0],
        name: "the edge of the fixed support",
        stress: { first: 90, refined: peak },
      },
    ],
    yieldStrength: 276,
    targetSafetyFactor: 2,
    extremes: [],
    deformation: null,
  })

describe("legend notes", () => {
  it("say the hatched peak briefly", () => {
    expect(hatched(114.7).notes).toContainEqual({
      mark: "hatch",
      text: "Hatched: the edge of the fixed support, 114.7 MPa left out",
    })
  })

  it("wrap inside the legend rather than run past it", () => {
    const html = renderToStaticMarkup(
      createElement(Legend, {
        model: hatched(123456.7),
        colormap: "rainbow",
        banded: false,
        stale: false,
      }),
    )
    expect(html).toContain("123,457 MPa left out")
    expect(html).not.toContain("whitespace-nowrap")
  })
})
