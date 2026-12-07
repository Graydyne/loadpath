import { describe, expect, it } from "vitest"
import { applyPose, freeMotionSentence, motionMarks, motionPose } from "../src/free-motion"

const part = { centre: [10, 0, 0] as const, diagonal: 100 }

describe("free motion", () => {
  it("says the motions in one phrase, tilted axes in words", () => {
    expect(
      freeMotionSentence([
        { kind: "slide", axis: "X", vector: [1, 0, 0] },
        { kind: "slide", axis: "Y", vector: [0, 1, 0] },
        { kind: "turn", axis: null, vector: [1, 1, 0], through: [0, 0, 0] },
      ]),
    ).toBe("Free to slide along X and Y and turn about a tilted axis.")
    expect(freeMotionSentence([])).toBe("")
  })

  it("slides the part along its free direction and turns it about its own axis", () => {
    const slide = motionPose({ kind: "slide", axis: "Y", vector: [0, 1, 0] }, 1, part)
    expect(applyPose(slide, [0, 0, 0])[1]).toBeCloseTo(14)
    const turn = { kind: "turn", axis: "Z", vector: [0, 0, 1], through: [5, 5, 0] } as const
    const pose = motionPose(turn, 1, part)
    // Points on the axis stay put; others swing about it, keeping their distance.
    expect(applyPose(pose, [5, 5, 30]).map((x) => Math.round(x * 1e6) / 1e6)).toEqual([5, 5, 30])
    const moved = applyPose(pose, [15, 5, 0])
    expect(Math.hypot(moved[0] - 5, moved[1] - 5)).toBeCloseTo(10)
    expect(moved[1]).toBeGreaterThan(5)
    expect(motionPose(turn, 0, part)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])
  })

  it("draws an arrow past the part for a slide and an arc round the axis for a turn", () => {
    const [slide, turn] = motionMarks(
      [
        { kind: "slide", axis: "X", vector: [1, 0, 0] },
        { kind: "turn", axis: "Z", vector: [0, 0, 1], through: [10, 0, 0] },
      ],
      part,
    )
    expect(slide?.path).toHaveLength(2)
    expect(slide?.tip[0]).toBeGreaterThan(part.centre[0] + part.diagonal / 2)
    const radii = (turn?.path ?? []).map((p) => Math.hypot(p[0] - 10, p[1]))
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(1e-9)
    expect((turn?.path ?? []).every((p) => p[2] === 0)).toBe(true)
  })
})
