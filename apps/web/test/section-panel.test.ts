import { describe, expect, it } from "vitest"
import { clipPlane, movePlane } from "@loadpath/viewport"
import { flipped, squareTo } from "../src/components/viewport/SectionPanel"
import { facingAxis } from "../src/lib/view-look"

const BLOCK = Float32Array.of(0, 0, 0, 100, 60, 20)

describe("the section panel on any plane", () => {
  it("places a one-click section with its cut face toward the camera", () => {
    // Looking down from above (−Z), the removed side is the one toward the person: +Z.
    expect(facingAxis([0, 0, -1])).toBe("+Z")
    expect(facingAxis([-1, -1, -1.2])).toBe("+Z")
    expect(facingAxis([0.2, 1, 0])).toBe("-Y")
  })

  it("squares a section through the weakest spot to another axis, still through it", () => {
    const weakest = { normal: "+Y", through: [80, 12, 20], label: "the weakest spot" } as const
    expect(squareTo(weakest, "X")).toEqual({ ...weakest, normal: "+X" })
    expect(squareTo({ normal: "-Z", at: 5 }, "X")).toEqual({ normal: "-X" })
    expect(squareTo({ normal: [1, 0, 1], through: [1, 2, 3] }, "Y")).toEqual({
      normal: "+Y",
      through: [1, 2, 3],
    })
  })

  it("flips the removed side and keeps the plane, slanted or square", () => {
    expect(flipped({ normal: "+Z", at: 10 })).toEqual({ normal: "-Z", at: 10 })
    const slanted = { normal: [1, 0, 1], through: [50, 30, 10] } as const
    const back = flipped(slanted)
    expect(back.normal).toEqual([-1, -0, -1])
    expect(clipPlane(back, BLOCK).offset).toBeCloseTo(-clipPlane(slanted, BLOCK).offset, 9)
  })

  it("slides a slanted plane along its normal, off the spot it went through", () => {
    const plane = clipPlane({ normal: [1, 0, 1], through: [50, 30, 10], label: "x" }, BLOCK)
    const moved = movePlane(plane, plane.offset + Math.SQRT2)
    expect(moved.label).toBeUndefined()
    expect(clipPlane(moved, BLOCK).offset).toBeCloseTo(plane.offset + Math.SQRT2, 9)
  })
})
