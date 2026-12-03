import { describe, expect, it } from "vitest"
import { scrubText } from "../src/lib/scrub"

const FORCE = { dimension: "force-or-mass", sign: "positive" } as const
const LENGTH = { dimension: "length", sign: "positive" } as const
const none = { shift: false, alt: false }

describe("scrubText", () => {
  it("moves by a step two orders below the value, in its own unit", () => {
    expect(scrubText("500 N", FORCE, 12, none)).toBe("512 N")
    expect(scrubText("1.5 mm", LENGTH, -20, none)).toBe("1.3 mm")
    expect(scrubText("2 kN", FORCE, 5, none)).toBe("2.05 kN")
  })

  it("goes ten times faster with Shift and ten times finer with Alt", () => {
    expect(scrubText("500 N", FORCE, 3, { shift: true, alt: false })).toBe("530 N")
    expect(scrubText("500 N", FORCE, 3, { shift: false, alt: true })).toBe("500.3 N")
  })

  it("stops at a value the field would reject instead of writing it", () => {
    expect(scrubText("1 mm", LENGTH, -500, none)).toBeNull()
  })

  it("does nothing to text that is not a value yet", () => {
    expect(scrubText("abc", LENGTH, 10, none)).toBeNull()
  })
})
