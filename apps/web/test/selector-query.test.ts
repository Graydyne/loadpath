import { describe, expect, it } from "vitest"
import {
  describeMatches,
  isMidTerm,
  queryCompletions,
  queryErrorSentence,
} from "../src/lib/selector-query"

const labels = (input: string) => queryCompletions(input).map((c) => c.label)

describe("queryCompletions", () => {
  it("offers the direction terms and surface types for a started term", () => {
    expect(labels(">")).toEqual([">X", ">Y", ">Z"])
    expect(labels("%CY")).toEqual(["%CYLINDER"])
    expect(labels("|")).toEqual(["|X", "|Y", "|Z"])
  })

  it("offers and/or after a complete term, and an index after >Z or <Z", () => {
    expect(labels(">Z")).toEqual(["[-2]", "and", "or"])
    expect(labels("%CYLINDER")).toEqual(["and", "or"])
    expect(labels(">Z[-2] ")).toEqual(["and", "or"])
  })

  it("offers not and the terms after and/or", () => {
    const next = labels("%CYLINDER and ")
    expect(next[0]).toBe("not")
    expect(next).toContain("|Z")
  })

  it("keeps what is typed and replaces only the partial term", () => {
    expect(queryCompletions("%CYLINDER and |").map((c) => c.text)).toContain("%CYLINDER and |Z")
    expect(queryCompletions(">Z")[0]?.text).toBe(">Z[-2]")
  })
})

describe("describeMatches", () => {
  it("says how many and which, in the server's names", () => {
    expect(describeMatches([{ name: "face.top" }])).toBe("1 match: face.top.")
    expect(describeMatches([1, 2, 3, 4].map((i) => ({ name: `f${i}` })))).toBe(
      "4 matches: f1, f2, f3 and 1 more.",
    )
  })
})

describe("isMidTerm", () => {
  it("is true while a term is half typed, so no parse error flashes", () => {
    expect(isMidTerm("%CY")).toBe(true)
    expect(isMidTerm("%CYLINDER and ")).toBe(true)
    expect(isMidTerm(">")).toBe(true)
  })
  it("is false once the input ends in a term, or cannot become one", () => {
    expect(isMidTerm("%CYLINDER and |Z")).toBe(false)
    expect(isMidTerm(">>Z")).toBe(false)
    expect(isMidTerm("%XYZ")).toBe(false)
  })
})

describe("queryErrorSentence", () => {
  it("keeps the reason and the fix, without the command envelope or the example", () => {
    expect(
      queryErrorSentence({
        message:
          'Invalid geometry.query command: field "target.query": "%CY" is not a surface type.',
        fix: 'Use one of %PLANE, %CYLINDER. Example of a valid geometry.query command: {"cmd":"geometry.query"}',
      }),
    ).toBe('"%CY" is not a surface type. Use one of %PLANE, %CYLINDER.')
  })
  it("passes other errors through", () => {
    expect(queryErrorSentence({ message: "There is no geometry to query.", fix: "" })).toBe(
      "There is no geometry to query.",
    )
  })
})
