import { describe, expect, it } from "vitest"
import { parseRange, parseScale } from "../src/lib/plot-options"

/* The legend's range boxes and the deformation factor box: only valid settings reach the store. */

describe("the legend range boxes", () => {
  it("leaves an empty box automatic", () => {
    expect(parseRange("", "")).toEqual({ range: "auto" })
    expect(parseRange("", "200")).toEqual({ range: { max: 200 } })
    expect(parseRange("−5", "")).toEqual({ range: { min: -5 } })
  })

  it("refuses a min at or above the max, and text that is not a number", () => {
    expect(parseRange("300", "200")).toEqual({ error: "The min must be below the max." })
    expect(parseRange("abc", "")).toHaveProperty("error")
  })
})

describe("the deformation factor box", () => {
  it("takes a factor above zero", () => {
    expect(parseScale("1")).toEqual({ scale: 1 })
    expect(parseScale(" 250 ")).toEqual({ scale: 250 })
  })

  it("refuses zero, a negative factor and an empty box", () => {
    for (const t of ["0", "-3", "", "x"]) expect(parseScale(t)).toHaveProperty("error")
  })
})
