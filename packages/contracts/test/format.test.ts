import { describe, expect, it } from "vitest"
import {
  formatCount,
  formatDataNumber,
  formatFactor,
  formatGrowth,
  formatNumber,
  formatPercent,
  formatPoint,
  formatVector,
  plural,
  tidyNumbers,
} from "../src/format"

// One formatter for every number Loadpath writes: the app, the report, the server and the
// solver once each had a copy, and they disagreed ("0.0001" vs "1e-4", "1.25e+6", "12.5" vs "13").
// UI audit #8: exponent form ("1.25e6 yield" next to "1,204") read as a different kind of number,
// so no number is ever written in exponent form: big ones are grouped, small ones plain decimals.
describe("formatNumber", () => {
  const cases: [string, number, number | undefined, string][] = [
    ["groups thousands", 26001, undefined, "26,001"],
    ["groups below the exponent range", 999_999, 6, "999,999"],
    ["4 significant figures by default", 51.0306, undefined, "51.03"],
    ["fewer when asked", 0.088584, 3, "0.0886"],
    ["trims trailing zeros", 1.5, undefined, "1.5"],
    ["trims to a whole number", 2.0001, undefined, "2"],
    ["a true minus sign", -51.03, undefined, "−51.03"],
    ["no negative zero", -0.00004, 1, "−0.00004"],
    ["plain decimals down to 1e-4", 0.0001, undefined, "0.0001"],
    ["plain small decimals", 0.000123456, undefined, "0.0001235"],
    ["plain decimals below 1e-4, true minus", 0.0000312, undefined, "0.0000312"],
    ["grouped from 1e6, 4 significant digits", 1_250_000, undefined, "1,250,000"],
    ["grouped and rounded above 1e6", 4_812_377, undefined, "4,812,000"],
    ["negative small decimals", -0.0000312, undefined, "−0.0000312"],
    ["tiny values keep their digits", 2e-7, undefined, "0.0000002"],
    ["zero", 0, undefined, "0"],
    ["not finite", Number.NaN, undefined, "—"],
  ]
  it.each(cases)("%s: %d → %s", (_why, v, sig, out) => {
    expect(formatNumber(v, sig)).toBe(out)
  })
})

// CSV from results.list is read by programs: a grouping comma would split a cell in two, and a
// true minus sign does not parse as a number.
describe("formatDataNumber", () => {
  it.each([
    [366.6667, "366.667"],
    [-51.03, "-51.03"],
    [1_250_000, "1250000"],
    [1_234_567.89, "1234570"],
    [0.0000312, "0.0000312"],
    [0.048, "0.048"],
    [-0.0000004, "-0.0000004"],
    [0, "0"],
    [Number.NaN, ""],
  ] as const)("%d → %s", (v, out) => {
    expect(formatDataNumber(v)).toBe(out)
  })
})

describe("formatFactor", () => {
  it.each([
    [1.36, "1.36"],
    [1.5, "1.50"],
    [5.4123, "5.41"],
    [9.999, "10.0"],
    [12.5, "12.5"],
    [99.96, "100"],
    [150, "150"],
    [1240.6, "1,241"],
    [0.82, "0.82"],
    [0.0001, "0.0001"],
    [-0.0012, "−0.0012"],
    [1e6, "1,000,000"],
  ])("%d → %s", (v, out) => {
    expect(formatFactor(v)).toBe(out)
  })
})

describe("counts, percentages and growth", () => {
  it("groups counts and agrees the noun", () => {
    expect(formatCount(26001)).toBe("26,001")
    expect(formatCount(-3)).toBe("−3")
    expect(plural(1, { one: "item", other: "items" })).toBe("1 item")
    expect(plural(26001, { one: "element", other: "elements" })).toBe("26,001 elements")
  })
  it("rounds percentages and signs growth", () => {
    expect(formatPercent(17.54527950635527)).toBe("18%")
    expect(formatPercent(0.0001)).toBe("< 0.01%")
    expect(formatPercent(0.25)).toBe("0.3%")
    expect(formatGrowth(40)).toBe("+40%")
    expect(formatGrowth(-3.2)).toBe("−3%")
  })
})

// Points once printed as "(1.5, -2)" in one sentence and "(1.5, −2) mm" in another.
describe("points and vectors", () => {
  it("round noise away and write a true minus", () => {
    expect(formatPoint([1.5, -2, 1e-12])).toBe("(1.5, −2, 0) mm")
    expect(formatVector([0.6, -0, -0.8])).toBe("(0.6, 0, −0.8)")
    expect(formatVector([0.57735, 0, 0])).toBe("(0.577, 0, 0)")
  })
})

describe("tidyNumbers", () => {
  it("tidies numbers inside sentences without exponent notation", () => {
    expect(tidyNumbers("26001 elements, peak 51.030612 MPa, residual 0.000123456")).toBe(
      "26,001 elements, peak 51.03 MPa, residual 0.0001235",
    )
    expect(tidyNumbers("moved 0.0000123456 mm")).toBe("moved 0.00001234 mm")
  })
  it("leaves years and already tidy numbers alone", () => {
    expect(tidyNumbers("In 2026 it moved 0.0213 mm and 17.5%.")).toBe(
      "In 2026 it moved 0.0213 mm and 17.5%.",
    )
  })
})
