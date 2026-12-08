import { describe, expect, it } from "vitest"
import { isFileOrSetName, splitForMiddle } from "../src/lib/middle-truncate"

// File and set names differ at their end (revision, date, the last segment), so they truncate in
// the middle: "SUP-4471-02_Mou…Bracket_revC.step". The head gives way; the tail stays whole.
describe("splitForMiddle", () => {
  it("keeps the end of a long file name, starting the tail at a word", () => {
    const { head, tail } = splitForMiddle("SUP-4471-02_Mounting-Bracket_revC.step")
    expect(tail).toBe("Bracket_revC.step")
    expect(head + tail).toBe("SUP-4471-02_Mounting-Bracket_revC.step")
  })

  it("keeps the last segments of a set name", () => {
    const { tail } = splitForMiddle("holes.mount.base_flange.counterbored_M8x1.25")
    expect(tail).toBe("counterbored_M8x1.25")
  })

  it("never splits a character, and always leaves a head to give way", () => {
    const name = "🦊-bracket-fixture-assembly-final.step"
    const { head, tail } = splitForMiddle(name)
    expect(head + tail).toBe(name)
    expect(head.length).toBeGreaterThan(0)
    expect(Array.from(tail).every((c) => name.includes(c))).toBe(true)
  })

  it("does not split a short name: it truncates at its end, like any word", () => {
    expect(splitForMiddle("hole3")).toEqual({ head: "hole3", tail: "" })
  })
})

describe("isFileOrSetName", () => {
  it("recognises part and study files and dotted set names", () => {
    expect(isFileOrSetName("SUP-4471-02_Mounting-Bracket_revC.step")).toBe(true)
    expect(isFileOrSetName("bracket v2.STP")).toBe(true)
    expect(isFileOrSetName("shelf.loadpath")).toBe(true)
    expect(isFileOrSetName("holes.mount.base_flange")).toBe(true)
  })

  it("leaves item names and sentences alone", () => {
    expect(isFileOrSetName("Fixed Geometry-1 (-Mounting holes-)")).toBe(false)
    expect(isFileOrSetName("Bolt preload M8 × 1.25 class 8.8")).toBe(false)
    expect(isFileOrSetName("Safety factor 1.36, target 2.")).toBe(false)
    expect(isFileOrSetName("Stress1")).toBe(false)
  })
})
